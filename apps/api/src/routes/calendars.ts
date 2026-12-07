import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { requireAuth, getAuthId } from '../middleware/auth'
import { ServiceError } from '../services/tool-core'
import { busyTimes, completeConnect, disconnectCalendar, isProvider, listCalendars, startConnect } from '../services/calendars'

/**
 * Google and Outlook calendars, for the look-ahead line. The app starts a sign-in, the provider
 * sends the person to the public callback below, and the app reads busy times from here.
 */
export function createCalendarRoutes(auth: MiddlewareHandler = requireAuth) {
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
  const provider = (c: Context) => {
    const p = c.req.param('provider')
    if (!isProvider(p)) throw new ServiceError('NOT_FOUND', 'Unknown calendar.', 404)
    return p
  }

  routes.get('/', (c) => handle(c, (authId) => listCalendars(authId)))

  /** GET /api/v1/calendars/busy?from&to: busy start and end times, never stored. */
  routes.get('/busy', (c) => handle(c, (authId) => busyTimes(authId, c.req.query('from') ?? '', c.req.query('to') ?? '')))

  routes.post('/:provider/connect', (c) => handle(c, (authId) => startConnect(authId, provider(c))))

  routes.delete('/:provider', (c) => handle(c, (authId) => disconnectCalendar(authId, provider(c))))

  return routes
}

export const calendarRoutes = createCalendarRoutes()

/** GET /calendars/oauth/:provider/callback: public; the provider sends the person here. */
export async function calendarCallback(c: Context) {
  const p = c.req.param('provider')
  if (!isProvider(p)) return c.json({ error: 'Not found' }, 404)
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  const to = await completeConnect(p, { code: c.req.query('code'), state: c.req.query('state'), error: c.req.query('error') })
  return c.redirect(to, 302)
}
