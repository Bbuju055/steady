import type { Context } from 'hono'
import { Hono } from 'hono'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { verifyBearer, type VerifiedToken } from '../middleware/auth'
import { touchLink } from '../services/connector/link'
import { isTrustedConnectorClient } from '../services/connector/clients'
import { createSteadyMcpServer } from './server'

/**
 * The Claude connector: a remote MCP server at /mcp (Streamable HTTP, stateless).
 * Sign-in is Supabase Auth's OAuth 2.1 server; this API is the resource server. Only
 * tokens Supabase issued to an OAuth client (they carry client_id) are accepted here, so
 * the app's own sign-in token can't be replayed against the connector, and only clients that
 * return to Claude's own origins are trusted (see services/connector/clients.ts).
 */

export function publicBaseUrl(c: Context): string {
  const configured = process.env.PUBLIC_API_URL?.replace(/\/$/, '')
  if (configured) return configured
  const url = new URL(c.req.url)
  const host = c.req.header('x-forwarded-host') ?? url.host
  const proto = c.req.header('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}

export function protectedResourceMetadata(c: Context) {
  const base = publicBaseUrl(c)
  const supabase = process.env.SUPABASE_URL?.replace(/\/$/, '')
  return {
    resource: `${base}/mcp`,
    authorization_servers: supabase ? [`${supabase}/auth/v1`] : [],
    bearer_methods_supported: ['header'],
    resource_name: 'Steady',
    resource_documentation: `${base}/connector`,
  }
}

function unauthorized(c: Context, error: 'invalid_request' | 'invalid_token', description: string) {
  const metadata = `${publicBaseUrl(c)}/.well-known/oauth-protected-resource/mcp`
  c.header('WWW-Authenticate', `Bearer resource_metadata="${metadata}", error="${error}", error_description="${description}"`)
  return c.json({ error, error_description: description }, 401)
}

export function createMcpRoutes(
  verify: (header: string | undefined) => Promise<VerifiedToken | null> = verifyBearer,
  isTrustedClient: (clientId: string) => Promise<boolean> = isTrustedConnectorClient
) {
  const routes = new Hono()

  routes.all('/', async (c) => {
    const header = c.req.header('Authorization')
    if (!header) return unauthorized(c, 'invalid_request', 'Sign in to Steady to use this connector.')

    let token: VerifiedToken | null
    try {
      token = await verify(header)
    } catch {
      token = null
    }
    if (!token) return unauthorized(c, 'invalid_token', 'The sign-in has expired. Sign in to Steady again.')
    if (!token.clientId) return unauthorized(c, 'invalid_token', 'This token was not issued to a connector.')

    let trusted: boolean
    try {
      trusted = await isTrustedClient(token.clientId)
    } catch (error) {
      console.error('mcp: client check failed', error instanceof Error ? error.message : String(error))
      return c.json({ error: 'temporarily_unavailable', error_description: 'Steady could not check this connection. Try again shortly.' }, 503)
    }
    if (!trusted) return unauthorized(c, 'invalid_token', 'This app is not allowed to use the Steady connector.')

    const allowed = await touchLink(token.sub, 'claude', token.clientId)
    if (!allowed) return unauthorized(c, 'invalid_token', 'Steady was disconnected from Claude in the app. Sign in again to reconnect.')

    if (c.req.method !== 'POST') {
      c.header('Allow', 'POST')
      return c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }, 405)
    }

    const server = createSteadyMcpServer(token.sub)
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await server.connect(transport)
    try {
      return await transport.handleRequest(c.req.raw)
    } finally {
      void server.close()
    }
  })

  return routes
}

export const mcpRoutes = createMcpRoutes()
