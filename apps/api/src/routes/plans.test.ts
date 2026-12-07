import { describe, test, expect, vi, beforeEach } from 'vitest'

// Mock prisma before importing the module under test.
vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    exercise: { findMany: vi.fn() },
    plan: { findFirst: vi.fn(), create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    session: { create: vi.fn() },
    sessionExercise: { create: vi.fn() },
    planVersion: { create: vi.fn() },
    planChangeProposal: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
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
import { ExperienceLevel, DisplayWeightUnit } from '@prisma/client'
import { createPlanRoutes } from './plans'
import { getStarterPlanSlugs } from '../services/plan-templates'
import { prisma } from '../db/client'

const TEST_AUTH_ID = 'auth_test_123'
const TEST_USER_ID = 'user_cuid_456'
const TEST_PLAN_ID = 'plan_cuid_789'

const userFixture = {
  id: TEST_USER_ID,
  authId: TEST_AUTH_ID,
  email: 'test@example.com',
  name: 'Test User',
  experienceLevel: ExperienceLevel.NEVER,
  displayWeightUnit: DisplayWeightUnit.LBS,
  trainingLocation: 'GYM',
  preferredDays: 3,
  equipment: null,
  healthContext: null,
  createdAt: new Date(),
  updatedAt: new Date(),
}

function buildExerciseFixtures() {
  const slugs = getStarterPlanSlugs()
  return slugs.map((slug, i) => ({
    id: `exercise_${i}`,
    slug,
    name: slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    muscleGroups: ['test'],
    equipment: ['test'],
    difficulty: 'BEGINNER',
    rationale: 'Test rationale',
    focusCues: ['Test cue'],
    demoUrl: null,
    alternativeIds: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  }))
}

const planWithSessionsFixture = {
  id: TEST_PLAN_ID,
  userId: TEST_USER_ID,
  name: 'Full Body Beginner',
  description: 'A simple full-body program...',
  weeksTotal: 4,
  daysPerWeek: 3,
  currentWeek: 1,
  currentVersion: 1,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  sessions: [
    {
      id: 'session_0',
      planId: TEST_PLAN_ID,
      name: 'Lower Body A',
      dayIndex: 0,
      estimatedMinutes: 40,
      focusAreas: ['quads', 'glutes'],
      createdAt: new Date(),
      updatedAt: new Date(),
      exercises: [
        {
          id: 'se_0',
          sessionId: 'session_0',
          exerciseId: 'exercise_0',
          order: 0,
          sets: 3,
          repsMin: 8,
          repsMax: 12,
          restSeconds: 90,
          suggestedWeightKg: 5,
          notes: null,
          exercise: { id: 'exercise_0', slug: 'goblet-squat', name: 'Goblet Squat' },
        },
        {
          id: 'se_1',
          sessionId: 'session_0',
          exerciseId: 'exercise_plank',
          order: 1,
          sets: 2,
          repsMin: 30,
          repsMax: 45,
          restSeconds: 45,
          suggestedWeightKg: null,
          notes: null,
          exercise: { id: 'exercise_plank', slug: 'plank', name: 'Plank' },
        },
      ],
    },
    {
      id: 'session_1',
      planId: TEST_PLAN_ID,
      name: 'Upper Body A',
      dayIndex: 1,
      estimatedMinutes: 40,
      focusAreas: ['back', 'shoulders'],
      createdAt: new Date(),
      updatedAt: new Date(),
      exercises: [
        {
          id: 'se_2',
          sessionId: 'session_1',
          exerciseId: 'exercise_push_up',
          order: 0,
          sets: 3,
          repsMin: 8,
          repsMax: 15,
          restSeconds: 60,
          suggestedWeightKg: null,
          notes: null,
          exercise: { id: 'exercise_push_up', slug: 'push-up', name: 'Push Up' },
        },
      ],
    },
  ],
}

function createStubAuth(authId: string | null): MiddlewareHandler {
  return async (c, next) => {
    if (authId) c.set('authId', authId)
    await next()
  }
}

function createTestApp(authId: string | null = TEST_AUTH_ID) {
  const app = new Hono()
  app.route('/plans', createPlanRoutes(createStubAuth(authId)))
  return app
}

type MockFn = ReturnType<typeof vi.fn>

function mockTransaction<T>(mockTx: T) {
  const mockedTransaction = vi.mocked(prisma.$transaction) as unknown as {
    mockImplementation: (impl: (fn: (tx: T) => unknown) => Promise<unknown>) => void
  }
  mockedTransaction.mockImplementation(async (fn) => fn(mockTx))
}

function idempotencyTx<T extends Record<string, unknown>>(mockTx: T) {
  return {
    idempotencyRecord: {
      create: vi.fn(),
      update: vi.fn(),
    },
    mutationLedgerEvent: {
      create: vi.fn().mockResolvedValue({ id: 'ledger_123' }),
    },
    ...mockTx,
  }
}

describe('POST /plans/assign', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('returns 401 when authId missing', async () => {
    const app = createTestApp(null)
    const res = await app.request('/plans/assign', { method: 'POST' })

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  test('returns 400 when user not found for authId', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null as never)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request('/plans/assign', { method: 'POST' })

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('User not found for authenticated session')
  })

  test('returns 500 when any needed exercise slug missing', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(userFixture as never)

    const partialExercises = buildExerciseFixtures().slice(0, 3)
    vi.mocked(prisma.exercise.findMany).mockResolvedValue(partialExercises as never)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request('/plans/assign', { method: 'POST' })

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Missing exercises in database')
    expect(Array.isArray(body.missingSlugs)).toBe(true)
    expect(body.missingSlugs.length).toBeGreaterThan(0)
    expect(body.hint).toBe('Run npm run db:seed:exercises first')
  })

  test('returns 409 when an active plan exists', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(userFixture as never)
    vi.mocked(prisma.exercise.findMany).mockResolvedValue(buildExerciseFixtures() as never)

    const existingPlanId = 'existing_plan_123'

    mockTransaction({
      plan: {
        findFirst: vi.fn().mockResolvedValue({ id: existingPlanId, isActive: true }),
        create: vi.fn(),
        findUnique: vi.fn(),
      },
      session: { create: vi.fn() },
      sessionExercise: { create: vi.fn() },
      planVersion: { create: vi.fn() },
    })

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request('/plans/assign', { method: 'POST' })

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toBe('You already have an active plan. Deactivate it first.')
    expect(body.activePlanId).toBe(existingPlanId)
  })

  describe('201 happy path', () => {
    let mockTx: {
      plan: { findFirst: MockFn; create: MockFn; findUnique: MockFn }
      session: { create: MockFn }
      sessionExercise: { create: MockFn }
      planVersion: { create: MockFn }
    }

    beforeEach(() => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(userFixture as never)
      vi.mocked(prisma.exercise.findMany).mockResolvedValue(buildExerciseFixtures() as never)

      mockTx = {
        plan: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: TEST_PLAN_ID }),
          findUnique: vi.fn().mockResolvedValue(planWithSessionsFixture),
        },
        session: { create: vi.fn().mockResolvedValue({ id: 'session_any' }) },
        sessionExercise: { create: vi.fn().mockResolvedValue({ id: 'se_any' }) },
        planVersion: { create: vi.fn().mockResolvedValue({ id: 'pv_1' }) },
      }

      mockTransaction(mockTx)
    })

    test('returns 201 with plan', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      const res = await app.request('/plans/assign', { method: 'POST' })

      expect(res.status).toBe(201)
      const body = await res.json()
      expect(body.plan?.id).toBe(TEST_PLAN_ID)
      expect(body.message).toBe(
        "Alright. Next 4 weeks are set. Start with Day 1 when you're ready."
      )
    })

    test('sessions are ordered by dayIndex asc', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      const res = await app.request('/plans/assign', { method: 'POST' })

      expect(res.status).toBe(201)
      const { plan } = await res.json()

      const sessions = plan.sessions
      for (let i = 1; i < sessions.length; i++) {
        expect(sessions[i].dayIndex).toBeGreaterThanOrEqual(sessions[i - 1].dayIndex)
      }
    })

    test('session exercises are ordered by order asc', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      const res = await app.request('/plans/assign', { method: 'POST' })

      expect(res.status).toBe(201)
      const { plan } = await res.json()

      for (const session of plan.sessions) {
        for (let i = 1; i < session.exercises.length; i++) {
          expect(session.exercises[i].order).toBeGreaterThanOrEqual(session.exercises[i - 1].order)
        }
      }
    })

    test('suggestedWeightKg is null for no-weight exercises', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      const res = await app.request('/plans/assign', { method: 'POST' })

      expect(res.status).toBe(201)
      const { plan } = await res.json()

      const noWeightSlugs = new Set(['push-up', 'plank', 'dead-bug', 'farmer-carry', 'bodyweight-squat'])

      for (const session of plan.sessions) {
        for (const ex of session.exercises) {
          if (noWeightSlugs.has(ex.exercise.slug)) {
            expect(ex.suggestedWeightKg).toBeNull()
          }
        }
      }
    })

    test('creates plan version snapshot', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      await app.request('/plans/assign', { method: 'POST' })

      expect(mockTx.planVersion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          planId: TEST_PLAN_ID,
          versionNumber: 1,
          changeReason: 'Initial plan assignment',
          changedBy: 'system',
        }),
      })
    })

    test('creates plan with explicit fields', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      await app.request('/plans/assign', { method: 'POST' })

      expect(mockTx.plan.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: TEST_USER_ID,
          currentWeek: 1,
          currentVersion: 1,
          isActive: true,
        }),
      })
    })

    test('queries exercises by needed slugs only', async () => {
      const app = createTestApp(TEST_AUTH_ID)
      await app.request('/plans/assign', { method: 'POST' })

      expect(prisma.exercise.findMany).toHaveBeenCalledWith({
        where: { slug: { in: getStarterPlanSlugs() } },
      })
    })
  })
})

describe('plan change proposal persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue(userFixture as never)
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue(null as never)
  })

  function pendingProposal(overrides: Record<string, unknown> = {}) {
    return {
      id: 'proposal_123',
      planId: TEST_PLAN_ID,
      userId: TEST_USER_ID,
      status: 'PENDING',
      reason: 'missed_day',
      summary: 'Move the missed session without cramming the week.',
      diff: {
        changes: [
          {
            type: 'move_session',
            from: { dayIndex: 1 },
            to: { dayIndex: 2 },
          },
        ],
      },
      fromVersion: 3,
      createdBy: 'agent',
      createdByChannel: 'chatgpt',
      approvedBy: null,
      approvalSource: null,
      approvedAt: null,
      rejectedBy: null,
      rejectionSource: null,
      rejectedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      expiredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      plan: { currentVersion: 3 },
      ...overrides,
    }
  }

  test('creates a pending proposal for an owned active plan without mutating plan state', async () => {
    const mockTx = idempotencyTx({
      plan: {
        findFirst: vi.fn().mockResolvedValue({
          id: TEST_PLAN_ID,
          userId: TEST_USER_ID,
          currentVersion: 3,
        }),
        update: vi.fn(),
      },
      planChangeProposal: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: 'proposal_123',
          status: 'PENDING',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...args.data,
        })),
      },
    })
    mockTransaction(mockTx)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request(`/plans/${TEST_PLAN_ID}/propose-change`, {
      method: 'POST',
      body: JSON.stringify({
        idempotencyKey: 'idem_propose_1',
        reason: 'missed_day',
        summary: 'Move the missed session without cramming the week.',
        diff: { changes: [{ type: 'move_session', from: { dayIndex: 1 }, to: { dayIndex: 2 } }] },
        createdBy: 'agent',
        createdByChannel: 'chatgpt',
      }),
    })

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.status).toBe('PENDING')
    expect(body.fromVersion).toBe(3)

    expect(mockTx.plan.findFirst).toHaveBeenCalledWith({
      where: {
        id: TEST_PLAN_ID,
        isActive: true,
        userId: TEST_USER_ID,
      },
      select: {
        id: true,
        userId: true,
        currentVersion: true,
      },
    })
    expect(mockTx.planChangeProposal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        planId: TEST_PLAN_ID,
        userId: TEST_USER_ID,
        reason: 'missed_day',
        fromVersion: 3,
        createdBy: 'agent',
        createdByChannel: 'chatgpt',
      }),
    })
    expect(mockTx.plan.update).not.toHaveBeenCalled()
    expect(prisma.planVersion.create).not.toHaveBeenCalled()
  })

  test('does not create a proposal for a plan outside the authenticated owner scope', async () => {
    const mockTx = idempotencyTx({
      plan: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      planChangeProposal: { create: vi.fn() },
    })
    mockTransaction(mockTx)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request('/plans/plan_other_user/propose-change', {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: 'idem_propose_other_1', reason: 'missed_day' }),
    })

    expect(res.status).toBe(404)
    expect(mockTx.planChangeProposal.create).not.toHaveBeenCalled()
  })

  test('rejects a pending proposal without mutating plan state', async () => {
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(pendingProposal()),
        update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          ...pendingProposal(),
          ...args.data,
        })),
      },
    })
    mockTransaction(mockTx)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request(`/plans/${TEST_PLAN_ID}/proposals/proposal_123/reject`, {
      method: 'POST',
      body: JSON.stringify({
        idempotencyKey: 'idem_reject_1',
        rejectedBy: 'user',
        rejectionSource: 'mobile',
      }),
    })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('REJECTED')
    expect(body.rejectedBy).toBe('user')
    expect(body.rejectionSource).toBe('mobile')
    expect(mockTx.planChangeProposal.update).toHaveBeenCalledWith({
      where: { id: 'proposal_123' },
      data: expect.objectContaining({
        status: 'REJECTED',
        rejectedBy: 'user',
        rejectionSource: 'mobile',
      }),
    })
    expect(prisma.plan.update).not.toHaveBeenCalled()
    expect(prisma.planVersion.create).not.toHaveBeenCalled()
  })

  test('blocks approval when proposal fromVersion is stale', async () => {
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(
          pendingProposal({ fromVersion: 3, plan: { currentVersion: 4 } })
        ),
        update: vi.fn(),
      },
      plan: { update: vi.fn() },
      planVersion: { create: vi.fn() },
    })
    mockTransaction(mockTx)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request(`/plans/${TEST_PLAN_ID}/proposals/proposal_123/approve`, {
      method: 'POST',
      body: JSON.stringify({
        idempotencyKey: 'idem_approve_stale_1',
        approvedBy: 'user',
        approvalSource: 'mobile',
      }),
    })

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.code).toBe('STALE_PROPOSAL')
    expect(body.error.details).toEqual({
      proposalId: 'proposal_123',
      fromVersion: 3,
      currentVersion: 4,
    })
    expect(mockTx.planChangeProposal.update).not.toHaveBeenCalled()
    expect(mockTx.plan.update).not.toHaveBeenCalled()
    expect(mockTx.planVersion.create).not.toHaveBeenCalled()
  })

  test('blocks approval when proposal is expired and marks it expired', async () => {
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(
          pendingProposal({ expiresAt: new Date(Date.now() - 60_000) })
        ),
        update: vi.fn().mockResolvedValue(pendingProposal({ status: 'EXPIRED', expiredAt: new Date() })),
      },
      plan: { update: vi.fn() },
      planVersion: { create: vi.fn() },
    })
    mockTransaction(mockTx)

    const app = createTestApp(TEST_AUTH_ID)
    const res = await app.request(`/plans/${TEST_PLAN_ID}/proposals/proposal_123/approve`, {
      method: 'POST',
      body: JSON.stringify({
        idempotencyKey: 'idem_approve_expired_1',
        approvedBy: 'user',
        approvalSource: 'mobile',
      }),
    })

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.code).toBe('EXPIRED_PROPOSAL')
    expect(mockTx.planChangeProposal.update).toHaveBeenCalledWith({
      where: { id: 'proposal_123' },
      data: expect.objectContaining({
        status: 'EXPIRED',
      }),
    })
    expect(mockTx.plan.update).not.toHaveBeenCalled()
    expect(mockTx.planVersion.create).not.toHaveBeenCalled()
  })
})
