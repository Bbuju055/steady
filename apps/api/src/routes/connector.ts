import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { requireAuth, getAuthId, getAuthEmail } from '../middleware/auth'
import { ServiceError } from '../services/tool-core'
import { connectLink, disconnectLink, linkStatus } from '../services/connector/link'
import { connectorInbox } from '../services/connector/proposals'
import { revokeConnectorGrants } from '../services/connector/grants'
import { claudeSettings, listActivity, listRecentlyDeleted, undoActivity } from '../services/connector/activity'
import { isAccess, setConnectionAccess, setPlanAccess } from '../services/connector/permissions'
import { prisma } from '../db/client'

async function userIdOf(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user.id
}

function accessFrom(body: unknown, allowNull: boolean) {
  const value = (body as { access?: unknown } | null)?.access
  if (allowNull && value === null) return null
  if (!isAccess(value)) throw new ServiceError('VALIDATION_FAILED', `access must be "read", "suggest" or "edit"${allowNull ? ', or null to follow the default' : ''}.`, 400)
  return value
}

/**
 * The app's side of the Claude connector: what's waiting from Claude, and connect or
 * disconnect. Approving and rejecting go through the usual plan proposal and import routes.
 */
export function createConnectorRoutes(auth: MiddlewareHandler = requireAuth, revokeGrants: typeof revokeConnectorGrants = revokeConnectorGrants) {
  const routes = new Hono()
  routes.use('*', auth)

  const handle = async (c: Context, fn: (authId: string) => Promise<unknown>) => {
    const authId = getAuthId(c)
    if (!authId) return c.json({ error: 'Unauthorized' }, 401)
    try {
      return c.json(await fn(authId))
    } catch (error) {
      if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
      throw error
    }
  }

  routes.get('/', (c) =>
    handle(c, async (authId) => ({ links: await linkStatus(authId), inbox: await connectorInbox(authId) }))
  )

  routes.post('/claude/connect', (c) => handle(c, (authId) => connectLink(authId, 'claude', getAuthEmail(c))))

  /**
   * POST /api/v1/connector/claude/disconnect: blocks Claude straight away, then revokes its
   * OAuth grant so its refresh tokens die too. Claude has to be allowed again to come back.
   */
  routes.post('/claude/disconnect', (c) =>
    handle(c, async (authId) => {
      const result = await disconnectLink(authId, 'claude')
      const token = c.req.header('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
      try {
        const { failed } = await revokeGrants(token)
        if (failed) console.error('connector: some grants could not be revoked', failed)
        return { ...result, accessRevoked: failed === 0 }
      } catch (error) {
        console.error('connector: revoking grants failed', error instanceof Error ? error.message : String(error))
        return { ...result, accessRevoked: false }
      }
    })
  )

  routes.get('/claude/settings', (c) => handle(c, (authId) => claudeSettings(authId)))

  routes.put('/claude/access', async (c) => {
    const body = await c.req.json().catch(() => null)
    return handle(c, async (authId) => setConnectionAccess(await userIdOf(authId), accessFrom(body, false)!))
  })

  routes.put('/claude/plans/:planId/access', async (c) => {
    const body = await c.req.json().catch(() => null)
    return handle(c, async (authId) => setPlanAccess(await userIdOf(authId), c.req.param('planId'), accessFrom(body, true)))
  })

  routes.get('/claude/activity', (c) => handle(c, (authId) => listActivity(authId)))

  routes.post('/claude/activity/:id/undo', (c) => handle(c, (authId) => undoActivity(authId, c.req.param('id'))))

  routes.get('/claude/deleted', (c) => handle(c, (authId) => listRecentlyDeleted(authId)))

  return routes
}

export const connectorRoutes = createConnectorRoutes()
