import { describe, test, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    session: { findFirst: vi.fn() },
    plan: { findFirst: vi.fn(), update: vi.fn() },
    planVersion: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    workoutLog: {
      findFirst: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
    },
    idempotencyRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    mutationLedgerEvent: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { createPlanRoutes } from './plans'
import { prisma } from '../db/client'

const TEST_AUTH_ID = 'auth_safe_123'

function createStubAuth(authId: string | null): MiddlewareHandler {
  return async (c, next) => {
    if (authId) c.set('authId', authId)
    await next()
  }
}

function createTestApp(authId: string | null = TEST_AUTH_ID) {
  const app = new Hono()
  const auth = createStubAuth(authId)
  app.route('/plans', createPlanRoutes(auth))
  return app
}

describe('foundation safety guardrails', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue(null as never)
  })

  test('plan reads are scoped to the authenticated owner', async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue(null)

    const app = createTestApp()
    const res = await app.request('/plans/plan_other_user')

    expect(res.status).toBe(404)
    expect(prisma.plan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'plan_other_user',
          user: { authId: TEST_AUTH_ID },
          deletedAt: null,
        },
      })
    )
  })

  test('plan versions do not query version history for a non-owned plan', async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue(null)

    const app = createTestApp()
    const res = await app.request('/plans/plan_other_user/versions')

    expect(res.status).toBe(404)
    expect(prisma.planVersion.findMany).not.toHaveBeenCalled()
  })

})
