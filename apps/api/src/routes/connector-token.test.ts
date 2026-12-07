import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// Any database access fails the test: a connector token must be refused before a handler runs.
vi.mock('../db/client', () => ({
  prisma: new Proxy({}, { get: (_t, key) => { throw new Error(`database touched: ${String(key)}`) } }),
}))

import { setTokenVerifier } from '../middleware/auth'

const CONNECTOR = 'Bearer connector-token'

const PUBLIC = new Set(['POST /api/v1/billing/revenuecat', 'GET /api/v1/shares/:token', 'POST /api/v1/internal/push/letters'])

describe('connector tokens on the app API', () => {
  beforeAll(() => {
    setTokenVerifier(async (token) => (token === 'connector-token' ? { sub: 'auth_1', clientId: 'client_claude' } : { sub: 'auth_1' }))
  })
  afterAll(() => setTokenVerifier(null))

  test('every signed-in route refuses them before doing anything', async () => {
    const { default: app } = await import('../app')
    const routes = app.routes.filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/v1/'))
    expect(routes.length).toBeGreaterThan(40)
    const seen: string[] = []
    for (const r of routes) {
      const key = `${r.method} ${r.path}`
      if (PUBLIC.has(key)) continue
      const path = r.path.replace(/:([A-Za-z]+)/g, 'x')
      const res = await app.request(path, {
        method: r.method,
        headers: { Authorization: CONNECTOR, 'content-type': 'application/json' },
        body: r.method === 'GET' ? undefined : '{}',
      })
      seen.push(`${key} -> ${res.status}`)
      expect(res.status, key).toBe(403)
      const body = (await res.json()) as { error?: { code?: string } }
      expect(body.error?.code, key).toBe('CONNECTOR_TOKEN')
    }
    expect(seen.some((s) => s.startsWith('DELETE /api/v1/users/me '))).toBe(true)
    expect(seen.some((s) => s.startsWith('GET /api/v1/users/me/export'))).toBe(true)
    expect(seen.some((s) => s.startsWith('PUT /api/v1/connector/claude/access'))).toBe(true)
  })
})
