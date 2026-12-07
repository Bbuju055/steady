import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { prisma } from '../db/client'
import { refreshPro } from '../services/billing'
import { ServiceError } from '../services/tool-core'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function sameSecret(given: string | undefined, expected: string) {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The ids in a RevenueCat webhook that can be a Steady account (Supabase auth ids). */
export function webhookUserIds(body: unknown): string[] {
  const event = (body as { event?: Record<string, unknown> } | null)?.event
  if (!event) return []
  const ids = [event.app_user_id, event.original_app_user_id, ...(Array.isArray(event.aliases) ? event.aliases : [])]
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && UUID.test(id)))]
}

/**
 * POST /api/v1/billing/revenuecat: RevenueCat's webhook. The body only says whose status changed;
 * the new status is always read back from RevenueCat's API, so a forged body can't grant Pro.
 * Off (404) until REVENUECAT_WEBHOOK_AUTH is set; RevenueCat sends it as the Authorization header.
 */
export const billingRoutes = new Hono()

billingRoutes.post('/revenuecat', async (c) => {
  const secret = process.env.REVENUECAT_WEBHOOK_AUTH
  if (!secret) return c.json({ error: 'Not found' }, 404)
  if (!sameSecret(c.req.header('authorization'), secret)) return c.json({ error: 'Unauthorized' }, 401)

  const ids = webhookUserIds(await c.req.json().catch(() => null))
  const known = await prisma.user.findMany({ where: { authId: { in: ids } }, select: { authId: true } })
  for (const { authId } of known) {
    try {
      await refreshPro(authId)
    } catch (error) {
      if (error instanceof ServiceError && error.status === 503) return c.json({ error: error.message }, 503)
      throw error
    }
  }
  return c.json({ ok: true, refreshed: known.length })
})
