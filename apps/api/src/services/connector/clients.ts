import { prisma } from '../../db/client'

/**
 * Which OAuth clients may use the connector. Anyone can register a client with Supabase's
 * OAuth server (dynamic registration is how Claude connects), and a client picks its own
 * name, so the name proves nothing. What a client can't fake is where its sign-in returns:
 * a client is trusted only when every redirect URI it registered is on Claude's own origins.
 */

const DEFAULT_ORIGINS = ['https://claude.ai', 'https://claude.com']

export function trustedRedirectOrigins(): string[] {
  const configured = process.env.CONNECTOR_REDIRECT_ORIGINS?.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean)
  return configured?.length ? configured : DEFAULT_ORIGINS
}

function originOf(uri: string): string | null {
  try {
    const url = new URL(uri)
    return url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}

/** True when the redirect URI returns to a trusted origin over https. */
export function isTrustedRedirect(uri: string, origins = trustedRedirectOrigins()): boolean {
  const origin = originOf(uri)
  return origin !== null && origins.includes(origin)
}

/** Supabase stores a client's redirect URIs as one comma-separated string. */
export function redirectUrisFrom(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)
}

export function isTrustedClient(redirectUris: string[], origins = trustedRedirectOrigins()): boolean {
  return redirectUris.length > 0 && redirectUris.every((u) => isTrustedRedirect(u, origins))
}

const TTL_MS = 10 * 60_000
const cache = new Map<string, { trusted: boolean; until: number }>()

/** For tests. */
export function clearClientCache() {
  cache.clear()
}

/**
 * Whether tokens issued to this OAuth client may use the connector. Reads the client from
 * Supabase Auth's own table; an unknown or deleted client is not trusted. Throws when the
 * lookup itself fails, so the caller fails closed.
 */
export async function isTrustedConnectorClient(clientId: string): Promise<boolean> {
  const hit = cache.get(clientId)
  if (hit && hit.until > Date.now()) return hit.trusted
  const rows = await prisma.$queryRaw<{ redirect_uris: string | null }[]>`
    SELECT redirect_uris FROM auth.oauth_clients
    WHERE id::text = ${clientId} AND deleted_at IS NULL
    LIMIT 1`
  const trusted = rows.length > 0 && isTrustedClient(redirectUrisFrom(rows[0].redirect_uris))
  cache.set(clientId, { trusted, until: Date.now() + TTL_MS })
  return trusted
}
