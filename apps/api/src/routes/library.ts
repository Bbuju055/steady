import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { getAuthId, requireAuth } from '../middleware/auth'
import { approveCandidate, draftWaiting, liveFigureSpecs, listCandidates, rejectCandidate, retryCandidate } from '../services/library-growth'
import { ServiceError } from '../services/tool-core'

const bearer = (header: string | undefined) => header?.replace(/^Bearer\s+/i, '') || null

/** The 3D figures the app draws, and the review queue for exercises Claude added. */
export function createLibraryRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()
  routes.use('*', auth)

  const handle = async (c: Context, run: () => Promise<unknown>) => {
    try {
      return c.json(await run())
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message, details: error.details } }, error.status)
      throw error
    }
  }

  routes.get('/figures', (c) => handle(c, () => liveFigureSpecs()))

  routes.get('/candidates', (c) =>
    handle(c, async () => {
      const list = await listCandidates((getAuthId(c) ?? ''))
      if (list.some((x) => x.status === 'WAITING')) void draftWaiting(bearer(c.req.header('authorization')))
      return list
    })
  )

  routes.post('/candidates/:id/approve', (c) => handle(c, () => approveCandidate((getAuthId(c) ?? ''), (c.req.param('id') ?? ''))))
  routes.post('/candidates/:id/reject', (c) => handle(c, () => rejectCandidate((getAuthId(c) ?? ''), (c.req.param('id') ?? ''))))
  routes.post('/candidates/:id/redraft', (c) => handle(c, () => retryCandidate((getAuthId(c) ?? ''), (c.req.param('id') ?? ''), bearer(c.req.header('authorization')) ?? '')))

  return routes
}

export const libraryRoutes = createLibraryRoutes()
