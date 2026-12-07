import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    plan: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    session: { findFirst: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    sessionExercise: { deleteMany: vi.fn(), upsert: vi.fn() },
    workoutLog: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    planChangeProposal: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    planVersion: {
      create: vi.fn(),
      findFirst: vi.fn(),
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

vi.mock('../services/decision-engine', () => ({
  getRecommendation: vi.fn(),
}))

import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { DisplayWeightUnit, ExperienceLevel, TrainingLocation } from '@prisma/client'
import { getRecommendation } from '../services/decision-engine'
import { prisma } from '../db/client'
import { createToolRoutes } from './tools'

const USER_AUTH_ID = 'auth_tools_123'
const USER_ID = 'user_tools_123'
const PLAN_ID = 'plan_tools_123'

const userFixture = {
  id: USER_ID,
  authId: USER_AUTH_ID,
  email: 'tools@example.com',
  name: 'Tools User',
  experienceLevel: ExperienceLevel.NEVER,
  trainingLocation: TrainingLocation.GYM,
  preferredDays: 3,
  equipment: null,
  displayWeightUnit: DisplayWeightUnit.LBS,
  healthContext: null,
  createdAt: new Date(),
  updatedAt: new Date(),
}

function createStubAuth(authId: string | null): MiddlewareHandler {
  return async (c, next) => {
    if (authId) c.set('authId', authId)
    await next()
  }
}

function createTestApp(authId: string | null = USER_AUTH_ID) {
  const app = new Hono()
  app.route('/api/v1/tools', createToolRoutes(createStubAuth(authId)))
  return app
}

function mockAuthenticatedUser() {
  vi.mocked(prisma.user.findUnique).mockResolvedValue(userFixture as never)
}

function mockTransaction<T>(mockTx: T) {
  vi.mocked(prisma.$transaction).mockImplementation(
    async (fn: (tx: T) => unknown) => fn(mockTx)
  )
}

function idempotencyTx<T extends Record<string, unknown>>(tx: T) {
  return {
    idempotencyRecord: {
      create: vi.fn(),
      update: vi.fn(),
    },
    mutationLedgerEvent: {
      create: vi.fn().mockResolvedValue({ id: 'ledger_tools_123' }),
    },
    ...tx,
  }
}

function workoutFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'workout_tools_123',
    userId: USER_ID,
    planId: PLAN_ID,
    sessionId: 'session_tools_123',
    startedAt: new Date(),
    completedAt: null,
    energyLevel: null,
    timeAvailable: null,
    displayWeightUnitAtStart: DisplayWeightUnit.LBS,
    exerciseLogs: [],
    feeling: null,
    notes: null,
    createdAt: new Date(),
    ...overrides,
  }
}

function pendingProposal(overrides: Record<string, unknown> = {}) {
  return {
    id: 'proposal_tools_123',
    planId: PLAN_ID,
    userId: USER_ID,
    status: 'PENDING',
    reason: 'Schedule changed.',
    summary: 'Move session 1 to session 2.',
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
    createdByChannel: 'rest',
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
    plan: { id: PLAN_ID, userId: USER_ID, currentVersion: 3 },
    ...overrides,
  }
}

describe('/api/v1/tools route adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue(null as never)
  })

  test('returns structured UNAUTHORIZED when auth middleware does not provide an auth id', async () => {
    const app = createTestApp(null)
    const res = await app.request('/api/v1/tools/context')

    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Unauthorized.',
        retryable: false,
        details: {},
      },
    })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })

  test('fails closed when presented capabilities do not include the route capability', async () => {
    const app = createTestApp()
    const res = await app.request('/api/v1/tools/recommend-today', {
      method: 'POST',
      headers: {
        'X-Steady-Capabilities': 'fitness:read_context',
      },
      body: JSON.stringify({ timeAvailable: 30 }),
    })

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toEqual({
      code: 'FORBIDDEN_CAPABILITY',
      message: 'Actor lacks a required capability for this tool.',
      retryable: false,
      details: {
        routeId: 'tools.recommend_today',
        requiredCapabilities: ['fitness:recommend'],
        missingCapabilities: ['fitness:recommend'],
      },
    })
  })

  test('recommend-today derives the user from auth and explicitly does not mutate the plan', async () => {
    mockAuthenticatedUser()
    vi.mocked(getRecommendation).mockResolvedValue({
      type: 'rest',
      estimatedMinutes: 0,
      rationale: 'Rest today.',
    })

    const app = createTestApp()
    const res = await app.request('/api/v1/tools/recommend-today', {
      method: 'POST',
      body: JSON.stringify({
        userId: 'client_supplied_other_user',
        timeAvailable: 30,
        energyLevel: 'NORMAL',
      }),
    })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      type: 'rest',
      mutatesPlan: false,
    })
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { authId: USER_AUTH_ID },
    })
    expect(getRecommendation).toHaveBeenCalledWith({
      userId: USER_ID,
      timeAvailable: 30,
      energyLevel: 'NORMAL',
    })
    expect(prisma.plan.update).not.toHaveBeenCalled()
    expect(prisma.planChangeProposal.create).not.toHaveBeenCalled()
    expect(prisma.workoutLog.create).not.toHaveBeenCalled()
  })

  test('log-set returns not found for a workout outside the authenticated user scope', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
    })
    mockTransaction(mockTx)

    const app = createTestApp()
    const res = await app.request('/api/v1/tools/workouts/workout_other_user/log-set', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'idem_tools_cross_user' },
      body: JSON.stringify({
        exerciseId: 'exercise_tools_123',
        setNumber: 1,
        status: 'done',
        reps: 8,
        weightKg: 40,
      }),
    })

    expect(res.status).toBe(404)
    await expect(res.json()).resolves.toMatchObject({
      error: {
        code: 'NOT_FOUND',
        message: 'Workout not found.',
        retryable: false,
      },
    })
    expect(mockTx.workoutLog.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'workout_other_user',
        userId: USER_ID,
      },
    })
    expect(mockTx.workoutLog.update).not.toHaveBeenCalled()
  })

  test('log-set replays duplicate idempotent calls without duplicating side effects', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue(workoutFixture()),
        update: vi.fn().mockResolvedValue({ id: 'workout_tools_123' }),
      },
    })
    mockTransaction(mockTx)

    const requestBody = {
      exerciseId: 'exercise_tools_123',
      setNumber: 1,
      status: 'done',
      reps: 8,
      weightKg: 40,
    }

    const app = createTestApp()
    const first = await app.request('/api/v1/tools/workouts/workout_tools_123/log-set', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'idem_tools_replay' },
      body: JSON.stringify(requestBody),
    })
    const firstBody = await first.json()
    const createCall = mockTx.idempotencyRecord.create.mock.calls[0][0] as {
      data: { requestHash: string }
    }

    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue({
      id: 'idem_record_tools_123',
      userId: USER_ID,
      key: 'idem_tools_replay',
      operation: 'workout.log_set',
      requestHash: createCall.data.requestHash,
      request: {},
      result: firstBody,
      ledgerEventId: 'ledger_tools_123',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never)

    const replay = await app.request('/api/v1/tools/workouts/workout_tools_123/log-set', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'idem_tools_replay' },
      body: JSON.stringify(requestBody),
    })

    expect(first.status).toBe(200)
    expect(replay.status).toBe(200)
    await expect(replay.json()).resolves.toEqual(firstBody)
    expect(mockTx.workoutLog.update).toHaveBeenCalledTimes(1)
    expect(mockTx.mutationLedgerEvent.create).toHaveBeenCalledTimes(1)
  })

  test('remove-set takes back only the last set of an exercise in an unfinished workout', async () => {
    mockAuthenticatedUser()
    const sets = [{ status: 'done', reps: 8, weightKg: 40 }, { status: 'done', reps: 7, weightKg: 40 }]
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue(workoutFixture({ exerciseLogs: [{ exerciseId: 'ex_1', sets }] })),
        update: vi.fn().mockResolvedValue({ id: 'workout_tools_123' }),
      },
    })
    mockTransaction(mockTx)
    const app = createTestApp()

    const notLast = await app.request('/api/v1/tools/workouts/workout_tools_123/remove-set', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem_remove_1' },
      body: JSON.stringify({ exerciseId: 'ex_1', setNumber: 1 }),
    })
    expect(notLast.status).toBe(400)
    expect(mockTx.workoutLog.update).not.toHaveBeenCalled()

    const last = await app.request('/api/v1/tools/workouts/workout_tools_123/remove-set', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem_remove_2' },
      body: JSON.stringify({ exerciseId: 'ex_1', setNumber: 2 }),
    })
    expect(last.status).toBe(200)
    const saved = mockTx.workoutLog.update.mock.calls[0][0] as { data: { exerciseLogs: { sets: unknown[] }[] } }
    expect(saved.data.exerciseLogs[0].sets).toHaveLength(1)
  })

  test('extra-set stores warm-ups and drop sets apart from the working sets, and removes the last one', async () => {
    mockAuthenticatedUser()
    const logs = [{ exerciseId: 'ex_1', sets: [] as unknown[] }]
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockImplementation(async () => workoutFixture({ exerciseLogs: JSON.parse(JSON.stringify(logs)) })),
        update: vi.fn().mockImplementation(async ({ data }: { data: { exerciseLogs: typeof logs } }) => {
          logs.splice(0, logs.length, ...data.exerciseLogs)
          return { id: 'workout_tools_123' }
        }),
      },
    })
    mockTransaction(mockTx)
    const app = createTestApp()
    const post = (path: string, key: string, body: unknown) =>
      app.request(`/api/v1/tools/workouts/workout_tools_123/${path}`, { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(body) })

    expect((await post('extra-set', 'idem_x1', { exerciseId: 'ex_1', kind: 'drop', reps: 10, weightKg: 30 })).status).toBe(400)
    expect((await post('extra-set', 'idem_x2', { exerciseId: 'ex_1', kind: 'cooldown', reps: 10, weightKg: 30 })).status).toBe(400)
    expect((await post('extra-set', 'idem_x3', { exerciseId: 'ex_1', kind: 'warmup', reps: 10, weightKg: 20 })).status).toBe(200)
    expect(logs[0]).toMatchObject({ sets: [], extraSets: [{ kind: 'warmup', reps: 10, weightKg: 20 }] })

    expect((await post('remove-extra-set', 'idem_x4', { exerciseId: 'ex_1' })).status).toBe(200)
    expect(logs[0]).toMatchObject({ extraSets: [] })
    expect((await post('remove-extra-set', 'idem_x5', { exerciseId: 'ex_1' })).status).toBe(400)
  })

  test('log-set keeps an optional effort rating (reps in reserve) and rejects one out of range', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      workoutLog: { findFirst: vi.fn().mockResolvedValue(workoutFixture()), update: vi.fn().mockResolvedValue({ id: 'workout_tools_123' }) },
    })
    mockTransaction(mockTx)
    const app = createTestApp()
    const log = (key: string, rir: number) =>
      app.request('/api/v1/tools/workouts/workout_tools_123/log-set', {
        method: 'PATCH',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ exerciseId: 'ex_1', setNumber: 1, status: 'done', reps: 8, weightKg: 40, rir }),
      })
    expect((await log('idem_rir_bad', 9)).status).toBe(400)
    expect((await log('idem_rir_ok', 2)).status).toBe(200)
    const saved = mockTx.workoutLog.update.mock.calls[0][0] as { data: { exerciseLogs: { sets: { rir?: number }[] }[] } }
    expect(saved.data.exerciseLogs[0].sets[0].rir).toBe(2)
  })

  test('log-set keeps the phone time of a set sent late', async () => {
    mockAuthenticatedUser()
    const startedAt = new Date(Date.now() - 30 * 60_000)
    const mockTx = idempotencyTx({
      workoutLog: { findFirst: vi.fn().mockResolvedValue({ ...workoutFixture(), startedAt }), update: vi.fn().mockResolvedValue({ id: 'workout_tools_123' }) },
    })
    mockTransaction(mockTx)
    const loggedAt = new Date(startedAt.getTime() + 5 * 60_000).toISOString()
    const res = await createTestApp().request('/api/v1/tools/workouts/workout_tools_123/log-set', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'idem_late_set' },
      body: JSON.stringify({ exerciseId: 'ex_1', setNumber: 1, status: 'done', reps: 8, weightKg: 40, loggedAt }),
    })
    expect(res.status).toBe(200)
    const saved = mockTx.workoutLog.update.mock.calls[0][0] as { data: { exerciseLogs: { sets: { loggedAt: string }[] }[] } }
    expect(saved.data.exerciseLogs[0].sets[0].loggedAt).toBe(loggedAt)
  })

  test('discard deletes an unfinished workout and refuses a finished one', async () => {
    mockAuthenticatedUser()
    const findFirst = vi.fn().mockResolvedValueOnce(workoutFixture({ completedAt: new Date() })).mockResolvedValueOnce(workoutFixture())
    const mockTx = idempotencyTx({ workoutLog: { findFirst, update: vi.fn(), delete: vi.fn().mockResolvedValue({}) } })
    mockTransaction(mockTx)
    const app = createTestApp()

    const finished = await app.request('/api/v1/tools/workouts/workout_tools_123/discard', { method: 'POST', headers: { 'Idempotency-Key': 'idem_discard_1' } })
    expect(finished.status).toBe(400)
    expect(mockTx.workoutLog.delete).not.toHaveBeenCalled()

    const open = await app.request('/api/v1/tools/workouts/workout_tools_123/discard', { method: 'POST', headers: { 'Idempotency-Key': 'idem_discard_2' } })
    expect(open.status).toBe(200)
    expect(mockTx.workoutLog.delete).toHaveBeenCalledWith({ where: { id: 'workout_tools_123' } })
  })

  test('discard with finished: true deletes a finished workout from history', async () => {
    mockAuthenticatedUser()
    const findFirst = vi.fn().mockResolvedValue(workoutFixture({ completedAt: new Date() }))
    const mockTx = idempotencyTx({ workoutLog: { findFirst, update: vi.fn(), delete: vi.fn().mockResolvedValue({}) } })
    mockTransaction(mockTx)
    const app = createTestApp()

    const res = await app.request('/api/v1/tools/workouts/workout_tools_123/discard', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem_delete_1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ finished: true }),
    })
    expect(res.status).toBe(200)
    expect(mockTx.workoutLog.delete).toHaveBeenCalledWith({ where: { id: 'workout_tools_123' } })
  })

  test('approve rejects existing non-pending proposals before mutation', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(
          pendingProposal({
            status: 'APPROVED',
            approvedAt: new Date(),
          })
        ),
        update: vi.fn(),
      },
      session: { update: vi.fn() },
      plan: { update: vi.fn() },
      planVersion: { create: vi.fn() },
    })
    mockTransaction(mockTx)

    const app = createTestApp()
    const res = await app.request('/api/v1/tools/plan-changes/proposal_tools_123/approve', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem_tools_non_pending' },
      body: JSON.stringify({ planId: PLAN_ID }),
    })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Only pending proposals can be approved.',
        retryable: false,
        details: {
          proposalId: 'proposal_tools_123',
          status: 'APPROVED',
        },
      },
    })
    expect(mockTx.session.update).not.toHaveBeenCalled()
    expect(mockTx.plan.update).not.toHaveBeenCalled()
    expect(mockTx.planVersion.create).not.toHaveBeenCalled()
  })

  test('approve returns a structured stale-proposal error', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(
          pendingProposal({
            fromVersion: 3,
            plan: { id: PLAN_ID, userId: USER_ID, currentVersion: 4 },
          })
        ),
      },
    })
    mockTransaction(mockTx)

    const app = createTestApp()
    const res = await app.request('/api/v1/tools/plan-changes/proposal_tools_123/approve', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem_tools_stale' },
      body: JSON.stringify({ planId: PLAN_ID }),
    })

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toEqual({
      error: {
        code: 'STALE_PROPOSAL',
        message: 'This proposal is stale because the plan changed after it was created.',
        retryable: false,
        details: {
          proposalId: 'proposal_tools_123',
          fromVersion: 3,
          currentVersion: 4,
        },
      },
    })
  })

  test('OpenAPI contract documents every published tool path', () => {
    const openApi = JSON.parse(
      readFileSync(new URL('../../../../docs/openapi/steady-tools.openapi.json', import.meta.url), 'utf8')
    ) as { paths: Record<string, unknown> }

    expect(Object.keys(openApi.paths)).toEqual([
      '/tools/context',
      '/tools/recommend-today',
      '/tools/workouts/start',
      '/tools/workouts/{id}/log-set',
      '/tools/workouts/{id}/correct-set',
      '/tools/workouts/{id}/remove-set',
      '/tools/workouts/{id}/extra-set',
      '/tools/workouts/{id}/remove-extra-set',
      '/tools/workouts/{id}/discard',
      '/tools/workouts/{id}/complete',
      '/tools/plan-changes/propose',
      '/tools/plan-changes/{id}',
      '/tools/plan-changes/{id}/approve',
      '/tools/plan-changes/{id}/reject',
      '/tools/plans/{id}/rollback',
    ])
  })
})
