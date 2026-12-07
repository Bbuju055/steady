/**
 * Ends a connected app's access at the source: Supabase Auth's OAuth grants. Revoking a grant
 * deletes that app's sessions and refresh tokens, so it can't mint new access tokens and has
 * to be allowed again from the consent page. Runs with the person's own sign-in token, the
 * same call the Supabase client makes for "revoke grant".
 */

type Fetch = typeof fetch

export interface RevokeResult {
  revoked: number
  failed: number
}

function authBase() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '')
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return null
  return { url: `${url}/auth/v1`, key }
}

function clientIdOf(grant: unknown): string | null {
  const g = grant as { client?: { id?: unknown }; client_id?: unknown } | null
  const id = g?.client?.id ?? g?.client_id
  return typeof id === 'string' && id ? id : null
}

/** Revokes every OAuth grant the person has made (connected apps are the only OAuth clients). */
export async function revokeConnectorGrants(accessToken: string, f: Fetch = fetch): Promise<RevokeResult> {
  const base = authBase()
  if (!base) throw new Error('Supabase Auth is not configured (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY).')
  const headers = { apikey: base.key, authorization: `Bearer ${accessToken}` }

  const list = await f(`${base.url}/user/oauth/grants`, { headers, signal: AbortSignal.timeout(10_000) })
  if (!list.ok) throw new Error(`Listing connected apps failed (${list.status}).`)
  const grants = (await list.json().catch(() => [])) as unknown
  const ids = [...new Set((Array.isArray(grants) ? grants : []).map(clientIdOf).filter((id): id is string => !!id))]

  let revoked = 0
  let failed = 0
  for (const id of ids) {
    const res = await f(`${base.url}/user/oauth/grants?client_id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null)
    if (res && (res.ok || res.status === 404)) revoked++
    else failed++
  }
  return { revoked, failed }
}
