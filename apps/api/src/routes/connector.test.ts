import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('../db/client', () => ({ prisma: {} }))
vi.mock('../services/connector/link', () => ({ connectLink: vi.fn(), disconnectLink: vi.fn(), linkStatus: vi.fn() }))

import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { disconnectLink } from '../services/connector/link'
import { createConnectorRoutes } from './connector'

const auth: MiddlewareHandler = async (c, next) => {
  c.set('authId', 'auth_1')
  await next()
}

function appWith(revoke: (token: string) => Promise<{ revoked: number; failed: number }>) {
  const app = new Hono()
  app.route('/connector', createConnectorRoutes(auth, revoke as never))
  return app
}

const disconnect = (app: Hono) => app.request('/connector/claude/disconnect', { method: 'POST', headers: { Authorization: 'Bearer app-token' } })

describe('disconnecting Claude', () => {
  beforeEach(() => {
    vi.mocked(disconnectLink).mockReset().mockResolvedValue({ connected: false })
  })

  test("blocks Claude, then revokes its grant with the person's token", async () => {
    const revoke = vi.fn(async () => ({ revoked: 1, failed: 0 }))
    const res = await disconnect(appWith(revoke))
    expect(await res.json()).toEqual({ connected: false, accessRevoked: true })
    expect(disconnectLink).toHaveBeenCalledWith('auth_1', 'claude')
    expect(revoke).toHaveBeenCalledWith('app-token')
    expect(vi.mocked(disconnectLink).mock.invocationCallOrder[0]).toBeLessThan(revoke.mock.invocationCallOrder[0])
  })

  test('still disconnects when the grant cannot be revoked, and says so', async () => {
    const res = await disconnect(appWith(async () => { throw new Error('auth down') }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ connected: false, accessRevoked: false })
  })
})
