import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { revokeConnectorGrants } from './grants'

function fakeFetch(grants: unknown, deleteStatus = 204) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (!init?.method || init.method === 'GET') return new Response(JSON.stringify(grants), { status: 200 })
    if (init.method === 'DELETE' && u.includes('client_id=')) return new Response(null, { status: deleteStatus })
    return new Response(null, { status: 500 })
  })
}

describe('revoking connected apps', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://ref.supabase.co/'
    process.env.SUPABASE_PUBLISHABLE_KEY = 'pk_test'
  })
  afterEach(() => {
    delete process.env.SUPABASE_PUBLISHABLE_KEY
  })

  test("revokes every grant with the person's own token", async () => {
    const f = fakeFetch([{ client: { id: 'c1', name: 'Claude' } }, { client: { id: 'c2' } }, { client: { id: 'c1' } }])
    expect(await revokeConnectorGrants('user-token', f as unknown as typeof fetch)).toEqual({ revoked: 2, failed: 0 })
    const calls = f.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET', (init?.headers as Record<string, string>).authorization])
    expect(calls).toEqual([
      ['https://ref.supabase.co/auth/v1/user/oauth/grants', 'GET', 'Bearer user-token'],
      ['https://ref.supabase.co/auth/v1/user/oauth/grants?client_id=c1', 'DELETE', 'Bearer user-token'],
      ['https://ref.supabase.co/auth/v1/user/oauth/grants?client_id=c2', 'DELETE', 'Bearer user-token'],
    ])
  })

  test('counts revocations that failed', async () => {
    const f = fakeFetch([{ client: { id: 'c1' } }], 500)
    expect(await revokeConnectorGrants('t', f as unknown as typeof fetch)).toEqual({ revoked: 0, failed: 1 })
  })

  test('throws when the list cannot be read or Auth is not configured', async () => {
    const bad = vi.fn(async () => new Response('no', { status: 401 }))
    await expect(revokeConnectorGrants('t', bad as unknown as typeof fetch)).rejects.toThrow('401')
    delete process.env.SUPABASE_PUBLISHABLE_KEY
    await expect(revokeConnectorGrants('t', bad as unknown as typeof fetch)).rejects.toThrow('not configured')
  })
})
