import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { PHOTO_LIMITS, PhotoError, preparePhotos } from '../services/import/photos'
import { requireAuth, getAuthId } from '../middleware/auth'
import { ServiceError } from '../services/tool-core'
import {
  approveImport,
  createImport,
  dismissImport,
  createSampleImport,
  getImport,
  listImports,
  searchExercises,
  updateCustomExercise,
  updateImport,
} from '../services/import/service'

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

const textImportSchema = z
  .object({
    text: z.string().min(1).max(200_000),
    fileName: z.string().max(200).nullish(),
  })
  .strict()

const updateSchema = z
  .object({
    program: z.unknown().optional(),
    matches: z
      .record(
        z.string(),
        z.object({
          exerciseId: z.string().nullable(),
          alternativeExerciseId: z.string().nullable().optional(),
        })
      )
      .optional(),
  })
  .strict()

const exerciseEditSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    rationale: z.string().max(600).optional(),
    focusCues: z.array(z.string().max(160)).max(8).optional(),
  })
  .strict()

const approveSchema = z
  .object({ startsOn: z.string().date().optional(), activate: z.boolean().optional() })
  .strict()

function errorResponse(c: Context, error: unknown) {
  if (error instanceof PhotoError) return invalid(c, error.message)
  if (error instanceof BodyTooLarge) return invalid(c, 'That upload is too large.', undefined, 413)
  if (error instanceof ServiceError) {
    return c.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable, details: error.details } },
      error.status
    )
  }
  throw error
}

/** Set by bodyLimit when a body without a Content-Length runs past the limit while streaming. */
class BodyTooLarge extends Error {}
function readBody<T>(read: Promise<T>): Promise<T | null> {
  return read.catch((error: unknown) => {
    if (error instanceof Error && error.name === 'BodyLimitError') throw new BodyTooLarge()
    return null
  })
}

function invalid(c: Context, message: string, issues?: unknown, status: 400 | 413 = 400) {
  return c.json({ error: { code: 'VALIDATION_FAILED', message, retryable: false, details: issues ? { issues } : {} } }, status)
}

function authIdOf(c: Context): string {
  const id = getAuthId(c)
  if (!id) throw new ServiceError('UNAUTHORIZED', 'Sign in again.', 401)
  return id
}

function bearer(c: Context) {
  const header = c.req.header('Authorization')
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined
}

/**
 * Plan import: upload a written program, review what was understood, approve it
 * into a plan. All routes are scoped to the signed-in user.
 */
export function createImportRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()
  routes.use('*', auth)

  // Enforced while the body streams in, so a missing or false Content-Length can't get past it.
  const multipartLimit = bodyLimit({ maxSize: PHOTO_LIMITS.maxTotalBytes + 256 * 1024, onError: (c) => invalid(c, 'That upload is too large.', undefined, 413) })
  const jsonLimit = bodyLimit({ maxSize: 1024 * 1024, onError: (c) => invalid(c, 'That text is too long to import.', undefined, 413) })
  const uploadLimit: MiddlewareHandler = (c, next) =>
    ((c.req.header('Content-Type') ?? '').startsWith('multipart/form-data') ? multipartLimit : jsonLimit)(c, next)
  routes.post('/', uploadLimit, async (c) => {
    const contentType = c.req.header('Content-Type') ?? ''

    try {
      const authId = authIdOf(c)
      if (contentType.startsWith('multipart/form-data')) {
        const form = await readBody(c.req.formData())
        const photos = (form?.getAll('photos') ?? []).filter((p): p is File => typeof p !== 'string')
        if (photos.length) {
          const prepared = await preparePhotos(await Promise.all(photos.map(async (p) => Buffer.from(await p.arrayBuffer()))))
          return c.json(await createImport({ authId, accessToken: bearer(c), photos: prepared }), 201)
        }
        const file = form?.get('file')
        if (!file || typeof file === 'string') return invalid(c, 'Attach the plan as a file named "file".')
        if (file.size > MAX_UPLOAD_BYTES) return invalid(c, 'That file is larger than 10 MB.')
        const view = await createImport({
          authId,
          accessToken: bearer(c),
          file: {
            buffer: Buffer.from(await file.arrayBuffer()),
            fileName: file.name || null,
            mimeType: file.type || null,
          },
        })
        return c.json(view, 201)
      }

      const parsed = textImportSchema.safeParse(await readBody(c.req.json()))
      if (!parsed.success) return invalid(c, 'Send a file, or JSON with the plan text.', parsed.error.issues)
      const view = await createImport({
        authId,
        accessToken: bearer(c),
        text: parsed.data.text,
        fileName: parsed.data.fileName ?? null,
      })
      return c.json(view, 201)
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.post('/sample', async (c) => {
    try {
      return c.json(await createSampleImport({ authId: authIdOf(c) }), 201)
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.get('/', async (c) => {
    try {
      return c.json(await listImports({ authId: authIdOf(c) }))
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.get('/:id', async (c) => {
    try {
      return c.json(await getImport({ authId: authIdOf(c), importId: c.req.param('id'), accessToken: bearer(c) }))
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.patch('/:id', async (c) => {
    const parsed = updateSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return invalid(c, 'Invalid import update.', parsed.error.issues)
    try {
      return c.json(
        await updateImport({
          authId: authIdOf(c),
          importId: c.req.param('id'),
          program: parsed.data.program,
          matches: parsed.data.matches,
        })
      )
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.post('/:id/approve', async (c) => {
    const parsed = approveSchema.safeParse((await c.req.json().catch(() => ({}))) ?? {})
    if (!parsed.success) return invalid(c, 'Invalid start date.', parsed.error.issues)
    try {
      const result = await approveImport({
        authId: authIdOf(c),
        importId: c.req.param('id'),
        startsOn: parsed.data.startsOn ? new Date(`${parsed.data.startsOn}T00:00:00Z`) : undefined,
        activate: parsed.data.activate,
      })
      return c.json(result, result.alreadyApproved ? 200 : 201)
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.post('/:id/dismiss', async (c) => {
    try {
      return c.json(await dismissImport({ authId: authIdOf(c), importId: c.req.param('id') }))
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.post('/:id/restore', async (c) => {
    try {
      return c.json(await dismissImport({ authId: authIdOf(c), importId: c.req.param('id'), restore: true }))
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  return routes
}

/** GET /api/v1/exercises?q= — library search for the review screen's swap picker. */
export function createExerciseRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()
  routes.use('*', auth)
  routes.get('/', async (c) => {
    const limit = Number(c.req.query('limit') ?? '30')
    try {
      return c.json(
        await searchExercises({
          authId: authIdOf(c),
          q: c.req.query('q'),
          limit: Number.isFinite(limit) && limit > 0 ? limit : 30,
        })
      )
    } catch (error) {
      return errorResponse(c, error)
    }
  })
  /** PATCH /exercises/:id  edit one of your own exercises: name, why, cues. */
  routes.patch('/:id', async (c) => {
    const parsed = exerciseEditSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return invalid(c, 'Check the exercise details.', parsed.error.issues)
    try {
      return c.json(await updateCustomExercise({ authId: authIdOf(c), id: c.req.param('id'), ...parsed.data }))
    } catch (error) {
      return errorResponse(c, error)
    }
  })
  return routes
}

export const importRoutes = createImportRoutes()
export const exerciseRoutes = createExerciseRoutes()
