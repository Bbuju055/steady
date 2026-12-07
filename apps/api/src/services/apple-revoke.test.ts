import { describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { decodeProtectedHeader, decodeJwt, importSPKI, jwtVerify } from 'jose'
import { appleClientSecret, appleConfig, revokeAppleAuthorization } from './apple-revoke'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const config = { teamId: 'TEAM123', keyId: 'KEY456', privateKey: pem, clientId: 'com.example.steady' }

function reply(status: number, body: unknown) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
}

describe('appleConfig', () => {
  it('needs the team id, key id and key, and defaults the client id', () => {
    expect(appleConfig({})).toBeNull()
    expect(appleConfig({ APPLE_TEAM_ID: 'T', APPLE_KEY_ID: 'K' })).toBeNull()
    expect(appleConfig({ APPLE_TEAM_ID: 'T', APPLE_KEY_ID: 'K', APPLE_PRIVATE_KEY: 'a\\nb' })).toEqual({
      teamId: 'T',
      keyId: 'K',
      privateKey: 'a\nb',
      clientId: 'com.example.steady',
    })
  })
})

describe('appleClientSecret', () => {
  it('is an ES256 JWT Apple can verify: kid, iss = team, sub = bundle id, aud = Apple, 5 minutes', async () => {
    const jwt = await appleClientSecret(config, 1_800_000_000)
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: 'ES256', kid: 'KEY456' })
    expect(decodeJwt(jwt)).toEqual({ iss: 'TEAM123', sub: 'com.example.steady', aud: 'https://appleid.apple.com', iat: 1_800_000_000, exp: 1_800_000_300 })
    const key = await importSPKI(publicKey.export({ type: 'spki', format: 'pem' }).toString(), 'ES256')
    await expect(jwtVerify(jwt, key, { currentDate: new Date(1_800_000_100 * 1000) })).resolves.toBeDefined()
  })
})

describe('revokeAppleAuthorization', () => {
  it('exchanges the code, then revokes the refresh token', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/auth/token') ? reply(200, { refresh_token: 'rt', access_token: 'at' }) : reply(200, '')
    ) as unknown as typeof fetch
    await expect(revokeAppleAuthorization('code1', { config, fetcher })).resolves.toBe('revoked')
    const calls = vi.mocked(fetcher).mock.calls
    expect(String(calls[0][0])).toBe('https://appleid.apple.com/auth/token')
    const tokenForm = new URLSearchParams(String((calls[0][1] as RequestInit).body))
    expect(Object.fromEntries(tokenForm)).toMatchObject({ client_id: 'com.example.steady', code: 'code1', grant_type: 'authorization_code' })
    expect(String(calls[1][0])).toBe('https://appleid.apple.com/auth/revoke')
    const revokeForm = new URLSearchParams(String((calls[1][1] as RequestInit).body))
    expect(Object.fromEntries(revokeForm)).toMatchObject({ token: 'rt', token_type_hint: 'refresh_token' })
  })

  it('skips without config or a code, and reports failures without throwing', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch
    await expect(revokeAppleAuthorization('code', { config: null, fetcher })).resolves.toBe('not_configured')
    await expect(revokeAppleAuthorization(null, { config, fetcher })).resolves.toBe('no_code')
    expect(fetcher).not.toHaveBeenCalled()

    const bad = vi.fn(async () => reply(400, { error: 'invalid_grant' })) as unknown as typeof fetch
    await expect(revokeAppleAuthorization('expired', { config, fetcher: bad })).resolves.toBe('failed')

    const down = vi.fn(async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    await expect(revokeAppleAuthorization('code', { config, fetcher: down })).resolves.toBe('failed')
  })
})
