import { createMiddleware } from 'hono/factory'
import type { Context } from 'hono'
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'

// Extend Hono context to include auth info
declare module 'hono' {
  interface ContextVariableMap {
    userId: string

    authId: string

    authEmail: string | undefined
  }
}

export interface VerifiedToken {
  sub: string
  email?: string

  clientId?: string
}

type Verifier = (token: string) => Promise<VerifiedToken>

let cachedVerifier: Verifier | null = null

/**
 * Supabase access-token verification.
 *
 * - Projects on asymmetric signing keys: verified against the project's JWKS
 *   (`SUPABASE_URL/auth/v1/.well-known/jwks.json`).
 * - Projects on the legacy shared secret: set `SUPABASE_JWT_SECRET` (HS256).
 *
 * Either way the audience must be `authenticated`, so anon keys are rejected.
 */
function getVerifier(): Verifier {
  if (cachedVerifier) return cachedVerifier

  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '')
  const secret = process.env.SUPABASE_JWT_SECRET
  const issuer = supabaseUrl ? `${supabaseUrl}/auth/v1` : undefined

  const toVerified = (payload: JWTPayload): VerifiedToken => {
    if (!payload.sub) throw new Error('Token has no subject')
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      ...(typeof payload.client_id === 'string' && payload.client_id ? { clientId: payload.client_id } : {}),
    }
  }

  if (secret) {
    const key = new TextEncoder().encode(secret)
    cachedVerifier = async (token) => {
      const { payload } = await jwtVerify(token, key, { audience: 'authenticated', issuer })
      return toVerified(payload)
    }
  } else if (supabaseUrl) {
    const jwks = createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`))
    cachedVerifier = async (token) => {
      const { payload } = await jwtVerify(token, jwks, { audience: 'authenticated', issuer })
      return toVerified(payload)
    }
  } else {
    cachedVerifier = async () => {
      throw new Error('Auth is not configured: set SUPABASE_URL (and SUPABASE_JWT_SECRET for legacy projects).')
    }
  }

  return cachedVerifier
}

/** For tests. */
export function setTokenVerifier(verifier: Verifier | null) {
  cachedVerifier = verifier
}

export async function verifyBearer(authHeader: string | undefined): Promise<VerifiedToken | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null
  return getVerifier()(authHeader.slice('Bearer '.length))
}

/**
 * Tokens Supabase's OAuth server issued to a connected app carry `client_id`. They are good
 * only at the connector (/mcp), which enforces what the person allowed that app to do. The
 * app's own API refuses them, so a connected app can't reach settings, exports, check-ins or
 * account deletion.
 */
export const CONNECTOR_TOKEN_ERROR = {
  code: 'CONNECTOR_TOKEN',
  message: 'This sign-in belongs to a connected app and only works through the connector.',
} as const

/**
 * Requires a valid Supabase access token from the person's own sign-in. Sets `authId` and
 * `authEmail`.
 */
export const requireAuth = createMiddleware(async (c, next) => {
  const header = c.req.header('Authorization')
  if (!header || !header.startsWith('Bearer ')) {
    return c.json({ error: 'Missing or invalid Authorization header' }, 401)
  }

  let verified: VerifiedToken | null
  try {
    verified = await verifyBearer(header)
  } catch {
    return c.json({ error: 'Invalid or expired token' }, 401)
  }
  if (!verified) return c.json({ error: 'Missing or invalid Authorization header' }, 401)
  if (verified.clientId) return c.json({ error: CONNECTOR_TOKEN_ERROR }, 403)
  c.set('authId', verified.sub)
  c.set('authEmail', verified.email)

  await next()
})

export function getAuthId(c: Context): string | undefined {
  return c.get('authId')
}

export function getAuthEmail(c: Context): string | undefined {
  return c.get('authEmail')
}
