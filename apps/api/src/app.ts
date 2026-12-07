import * as Sentry from '@sentry/node'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { HTTPException } from 'hono/http-exception'

// Error reporting is opt-in: set SENTRY_DSN to enable it.
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1'),

    sendDefaultPii: false,
  })
}

import { planRoutes } from './routes/plans'
import { sessionRoutes } from './routes/sessions'
import { userRoutes } from './routes/users'
import { toolRoutes } from './routes/tools'
import { importRoutes, exerciseRoutes } from './routes/imports'
import { libraryRoutes } from './routes/library'
import { sharePage, shareRoutes } from './routes/shares'
import { PRIVACY_POLICY_HTML } from './legal/privacy-policy'
import { HOME_PAGE_HTML } from './legal/home-page'
import { connectorRoutes } from './routes/connector'
import { calendarRoutes, calendarCallback } from './routes/calendars'
import { billingRoutes } from './routes/billing'
import { mcpRoutes, protectedResourceMetadata, publicBaseUrl } from './mcp/route'
import { consentPage, connectorDocsPage } from './legal/connector-pages'
import { trustedRedirectOrigins } from './services/connector/clients'
import { sendLetterPushes } from './services/push'

const app = new Hono()

app.use('*', logger())
// CORS: native apps don't send an Origin header, so this only affects browsers.
// ALLOWED_ORIGINS is a comma-separated list; unset means no cross-origin browser access.
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)
app.use('*', cors({
  origin: (origin) => (allowedOrigins.includes(origin) ? origin : null),
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
}))

// Health check. Browsers asking for HTML at / get the home page instead.
const health = { name: 'Steady API', status: 'healthy', version: '0.1.0' }
app.get('/', (c) => {
  if (c.req.header('accept')?.includes('text/html')) {
    c.header('Cache-Control', 'public, max-age=600')
    c.header('Vary', 'Accept')
    return c.html(HOME_PAGE_HTML)
  }
  c.header('Vary', 'Accept')
  return c.json(health)
})
app.get('/health', (c) => c.json(health))

const api = new Hono()

api.route('/users', userRoutes)
api.route('/plans', planRoutes)
api.route('/sessions', sessionRoutes)
api.route('/tools', toolRoutes)
api.route('/imports', importRoutes)
api.route('/exercises', exerciseRoutes)
api.route('/shares', shareRoutes)
api.route('/connector', connectorRoutes)
api.route('/calendars', calendarRoutes)
api.route('/billing', billingRoutes)
api.route('/library', libraryRoutes)

// Scheduled jobs run in-process (services/hourly.ts). This endpoint is a manual trigger, off until CRON_SECRET is set.
api.post('/internal/push/letters', async (c) => {
  const secret = process.env.CRON_SECRET
  if (!secret || c.req.header('x-cron-secret') !== secret) return c.json({ error: 'Not found' }, 404)
  return c.json(await sendLetterPushes())
})

app.route('/api/v1', api)

app.get('/p/:token', sharePage)

app.get('/privacy', (c) => {
  c.header('Cache-Control', 'public, max-age=3600')
  return c.html(PRIVACY_POLICY_HTML)
})

app.get('/calendars/oauth/:provider/callback', calendarCallback)

app.route('/mcp', mcpRoutes)
app.get('/.well-known/oauth-protected-resource', (c) => c.json(protectedResourceMetadata(c)))
app.get('/.well-known/oauth-protected-resource/mcp', (c) => c.json(protectedResourceMetadata(c)))
app.get('/oauth/consent', (c) => {
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '')
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!supabaseUrl || !publishableKey) return c.text('Connector sign-in is not configured.', 503)
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  return c.html(consentPage({ supabaseUrl, publishableKey, trustedOrigins: trustedRedirectOrigins() }))
})
app.get('/connector', (c) => {
  c.header('Cache-Control', 'public, max-age=3600')
  return c.html(connectorDocsPage({ mcpUrl: `${publicBaseUrl(c)}/mcp` }))
})

app.notFound((c) => {
  return c.json({ error: 'Not found' }, 404)
})

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse()
  }

  Sentry.captureException(err)
  console.error('Error:', err)
  return c.json({ error: 'Internal server error' }, 500)
})

export default app
