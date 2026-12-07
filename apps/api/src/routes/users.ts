import { isLibraryReviewer } from '../services/library-growth'
import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { z } from 'zod'
import { prisma } from '../db/client'
import { requireAuth, getAuthId, getAuthEmail } from '../middleware/auth'
import { deleteAccount, exportAccount } from '../services/account'
import { exerciseHistory } from '../services/history'
import { progressSummary, workoutDetail } from '../services/progress'
import { checkInInput, createCheckIn, deleteCheckIn, listCheckIns } from '../services/check-ins'
import { pushDeviceInput, registerPushDevice, removePushDevice } from '../services/push'
import { cancelRestEnd, restActivityInput, scheduleRestEnd } from '../services/rest-activity'
import { ServiceError } from '../services/tool-core'
import { proViewFor, refreshPro } from '../services/billing'
import { setWatchedLifts, watchedLiftsInput, watchedView } from '../services/watched-lifts'

const activePlanInclude = {
  plans: {
    where: { isActive: true },
    take: 1,
  },
} as const

const updateMeSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    displayWeightUnit: z.enum(['LBS', 'KG']).optional(),
    experienceLevel: z.enum(['NEVER', 'A_LITTLE', 'REGULARLY']).optional(),
    trainingLocation: z.enum(['GYM', 'HOME_EQUIPMENT', 'HOME_NOTHING']).optional(),
  })
  .strict()

const historyQuery = z.object({
  exerciseIds: z
    .string()
    .transform((v) => [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))])
    .pipe(z.array(z.string().min(1).max(64)).min(1).max(80)),
  days: z.coerce.number().int().min(1).max(365).optional(),
})

/**
 * Users can only read and change themselves. There are no by-id routes.
 */
export function createUserRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()
  routes.use('*', auth)

  routes.get('/me', async (c) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: 'Unauthorized' }, 401)

    const existing = await prisma.user.findUnique({
      where: { authId },
      include: activePlanInclude,
    })
    if (existing) return c.json({ ...existing, watched: await watchedView(existing.watchedLifts), isLibraryReviewer: isLibraryReviewer(authId) })

    const email = getAuthEmail(c) ?? `${authId}@users.steady.local`
    const user = await prisma.user.upsert({
      where: { authId },
      update: {},
      create: { authId, email },
      include: activePlanInclude,
    })
    return c.json({ ...user, watched: [] }, 201)
  })

  routes.get('/me/history', async (c) => {
    const parsed = historyQuery.safeParse({ exerciseIds: c.req.query('exerciseIds'), days: c.req.query('days') })
    if (!parsed.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: 'Pass exerciseIds as a comma-separated list (up to 80).' } }, 400)
    try {
      return c.json(await exerciseHistory(getAuthId(c), parsed.data.exerciseIds, parsed.data.days))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.get('/me/progress', async (c) => {
    const days = z.coerce.number().int().min(1).max(365).optional().safeParse(c.req.query('days'))
    if (!days.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: 'days must be 1 to 365.' } }, 400)
    try {
      return c.json(await progressSummary(getAuthId(c), days.data))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.get('/me/workouts/:id', async (c) => {
    try {
      return c.json(await workoutDetail(getAuthId(c), c.req.param('id')))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.get('/me/pro', async (c) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } }, 401)
    try {
      return c.json(await proViewFor(authId))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.post('/me/pro/refresh', async (c) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } }, 401)
    try {
      await refreshPro(authId)
      return c.json(await proViewFor(authId))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.put('/me/push-device', async (c) => {
    const parsed = pushDeviceInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: parsed.error.issues[0]?.message ?? 'Invalid device.' } }, 400)
    try {
      return c.json(await registerPushDevice(getAuthId(c), parsed.data))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.delete('/me/push-device', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null
    if (typeof body?.token !== 'string' || body.token.length > 300) return c.json({ error: { code: 'VALIDATION_FAILED', message: 'Send the token.' } }, 400)
    try {
      return c.json(await removePushDevice(getAuthId(c), body.token))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.put('/me/watched-lifts', async (c) => {
    const parsed = watchedLiftsInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: 'Send exerciseIds.' } }, 400)
    try {
      return c.json(await setWatchedLifts(getAuthId(c), parsed.data.exerciseIds))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.put('/me/rest-activity', async (c) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } }, 401)
    const parsed = restActivityInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: parsed.error.issues[0]?.message ?? 'Invalid rest.' } }, 400)
    return c.json(scheduleRestEnd(authId, parsed.data))
  })

  routes.delete('/me/rest-activity', async (c) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } }, 401)
    return c.json(cancelRestEnd(authId))
  })

  routes.get('/me/check-ins', async (c) => {
    try {
      return c.json(await listCheckIns(getAuthId(c)))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  /** POST /api/v1/users/me/check-ins: { date, bodyWeightKg?, note?, photoPaths? }. */
  routes.post('/me/check-ins', async (c) => {
    const parsed = checkInInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: parsed.error.issues[0]?.message ?? 'Invalid check-in.' } }, 400)
    try {
      return c.json(await createCheckIn(getAuthId(c), parsed.data), 201)
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  /** DELETE /api/v1/users/me/check-ins/:id: returns the photo paths so the phone can remove them. */
  routes.delete('/me/check-ins/:id', async (c) => {
    try {
      return c.json(await deleteCheckIn(getAuthId(c), c.req.param('id')))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.get('/me/export', async (c) => {
    try {
      const data = await exportAccount(getAuthId(c))
      return c.json(data, 200, { 'content-disposition': 'attachment; filename="steady-export.json"' })
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.delete('/me', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { confirm?: unknown; appleAuthorizationCode?: unknown } | null
    if (body?.confirm !== 'DELETE') return c.json({ error: { code: 'VALIDATION_FAILED', message: 'Confirm with "DELETE".' } }, 400)

    const code = body.appleAuthorizationCode
    if (code !== undefined && code !== null && (typeof code !== 'string' || code.length > 4096)) {
      return c.json({ error: { code: 'VALIDATION_FAILED', message: 'Invalid Apple authorization code.' } }, 400)
    }
    try {
      return c.json(await deleteAccount(getAuthId(c), { appleAuthorizationCode: code ?? null }))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  })

  routes.patch('/me', async (c) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: 'Unauthorized' }, 401)

    const parsed = updateMeSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({ error: 'Invalid profile update', issues: parsed.error.issues }, 400)
    }

    const user = await prisma.user.update({
      where: { authId },
      data: parsed.data,
      include: activePlanInclude,
    })
    return c.json(user)
  })

  return routes
}

export const userRoutes = createUserRoutes()
