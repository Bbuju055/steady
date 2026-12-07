import { describe, test, expect, beforeEach } from 'vitest'
import { Hono } from 'hono'
import { SignJWT } from 'jose'
import { requireAuth, setTokenVerifier, getAuthId } from './auth'

const SECRET = 'test-secret-at-least-32-characters-long!!'
const URL_ = 'https://example.supabase.co'

async function sign(claims: Record<string, unknown>, opts: { aud?: string; iss?: string; exp?: string } = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-uuid-1')
    .setAudience(opts.aud ?? 'authenticated')
    .setIssuer(opts.iss ?? `${URL_}/auth/v1`)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(new TextEncoder().encode(SECRET))
}

function app() {
  const a = new Hono()
  a.get('/me', requireAuth, (c) => c.json({ authId: getAuthId(c), email: c.get('authEmail') }))
  return a
}

describe('Supabase auth middleware', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = URL_
    process.env.SUPABASE_JWT_SECRET = SECRET
    setTokenVerifier(null)
  })

  test('accepts a valid access token and exposes sub + email', async () => {
    const token = await sign({ email: 'a@b.co' })
    const res = await app().request('/me', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ authId: 'user-uuid-1', email: 'a@b.co' })
  })

  test('rejects anon-audience tokens', async () => {
    const token = await sign({}, { aud: 'anon' })
    const res = await app().request('/me', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(401)
  })

  test('rejects tokens from another project', async () => {
    const token = await sign({}, { iss: 'https://other.supabase.co/auth/v1' })
    const res = await app().request('/me', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(401)
  })

  test('rejects missing header', async () => {
    const res = await app().request('/me')
    expect(res.status).toBe(401)
  })
})
