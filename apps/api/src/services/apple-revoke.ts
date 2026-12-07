import { SignJWT, importPKCS8 } from 'jose'

/**
 * Sign in with Apple: unlink Steady from the person's Apple ID when they delete their account
 * (Apple requires this for apps that offer Sign in with Apple).
 *
 * Apple only revokes a token it issued to us, and Supabase keeps none, so the phone asks Apple
 * for a fresh authorization code right before deleting. Here that code is exchanged for a
 * refresh token, which is then revoked. Both calls are authenticated with a short-lived
 * client secret signed by the Sign in with Apple key.
 *
 * Configuration (server secrets, never in the repo):
 *   APPLE_TEAM_ID       the Apple Developer team id
 *   APPLE_KEY_ID        the Sign in with Apple key's id
 *   APPLE_PRIVATE_KEY   the key's .p8 contents (PEM; literal "\n" sequences are accepted)
 *   APPLE_CLIENT_ID     the app's bundle id (default com.example.steady)
 */

const APPLE = 'https://appleid.apple.com'

export type AppleRevokeResult = 'revoked' | 'not_configured' | 'no_code' | 'failed'

interface AppleConfig {
  teamId: string
  keyId: string
  privateKey: string
  clientId: string
}

export function appleConfig(env: NodeJS.ProcessEnv = process.env): AppleConfig | null {
  const teamId = env.APPLE_TEAM_ID?.trim()
  const keyId = env.APPLE_KEY_ID?.trim()
  const privateKey = env.APPLE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim()
  if (!teamId || !keyId || !privateKey) return null
  return { teamId, keyId, privateKey, clientId: env.APPLE_CLIENT_ID?.trim() || 'com.example.steady' }
}

/** Apple's client secret: an ES256 JWT signed with the .p8 key, valid for five minutes. */
export async function appleClientSecret(config: AppleConfig, now = Math.floor(Date.now() / 1000)) {
  const key = await importPKCS8(config.privateKey, 'ES256')
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.keyId })
    .setIssuer(config.teamId)
    .setSubject(config.clientId)
    .setAudience(APPLE)
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(key)
}

async function postForm(path: string, form: Record<string, string>, fetcher: typeof fetch) {
  return fetcher(`${APPLE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(10_000),
  })
}

/**
 * Exchanges the authorization code and revokes the resulting token. Never throws: account
 * deletion goes ahead either way, and the outcome is returned so it can be logged.
 */
export async function revokeAppleAuthorization(
  authorizationCode: string | null | undefined,
  opts: { config?: AppleConfig | null; fetcher?: typeof fetch } = {}
): Promise<AppleRevokeResult> {
  const config = opts.config === undefined ? appleConfig() : opts.config
  if (!config) return 'not_configured'
  if (!authorizationCode) return 'no_code'
  const fetcher = opts.fetcher ?? fetch

  try {
    const clientSecret = await appleClientSecret(config)
    const tokenRes = await postForm(
      '/auth/token',
      { client_id: config.clientId, client_secret: clientSecret, code: authorizationCode, grant_type: 'authorization_code' },
      fetcher
    )
    if (!tokenRes.ok) {
      console.error('apple revoke: token exchange failed', tokenRes.status, await tokenRes.text().catch(() => ''))
      return 'failed'
    }
    const tokens = (await tokenRes.json()) as { refresh_token?: string; access_token?: string }
    const token = tokens.refresh_token ?? tokens.access_token
    if (!token) return 'failed'

    const revokeRes = await postForm(
      '/auth/revoke',
      {
        client_id: config.clientId,
        client_secret: clientSecret,
        token,
        token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token',
      },
      fetcher
    )
    if (!revokeRes.ok) {
      console.error('apple revoke: revoke failed', revokeRes.status)
      return 'failed'
    }
    return 'revoked'
  } catch (error) {
    console.error('apple revoke: unexpected failure', error instanceof Error ? error.message : String(error))
    return 'failed'
  }
}
