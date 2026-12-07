import { createHash } from 'node:crypto'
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
      deleteMany: vi.fn(),
    },
    mutationLedgerEvent: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

vi.mock('./decision-engine', () => ({
  getRecommendation: vi.fn(),
}))

import { DisplayWeightUnit, ExperienceLevel, TrainingLocation } from '@prisma/client'
import { prisma } from '../db/client'
import { getRecommendation } from './decision-engine'
import {
  approvePlanChange,
  completionTime,
  setTime,
  correctSet,
  findExerciseLog,
  getOrCreateExerciseLog,
  logSet,
  proposePlanChange,
  recommendToday,
  recoveredStart,
  rollbackPlan,
  startWorkout,
} from './tool-core'
import type { ServiceError } from './tool-core'

const USER_AUTH_ID = 'auth_core_123'
const USER_ID = 'user_core_123'
const PLAN_ID = 'plan_core_123'

const userFixture = {
  id: USER_ID,
  authId: USER_AUTH_ID,
  email: 'core@example.com',
  name: 'Core Test',
  experienceLevel: ExperienceLevel.NEVER,
  trainingLocation: TrainingLocation.GYM,
  preferredDays: 3,
  equipment: null,
  displayWeightUnit: DisplayWeightUnit.LBS,
  healthContext: null,
  createdAt: new Date(),
  updatedAt: new Date(),
}

function mockAuthenticatedUser() {
  vi.mocked(prisma.user.findUnique).mockResolvedValue(userFixture)
}

function mockTransaction(mockTx: unknown) {
  vi.mocked(prisma.$transaction).mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn(mockTx)
  )
}

function idempotencyTx<T extends Record<string, unknown>>(tx: T): T & {
  idempotencyRecord: { create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> }
  mutationLedgerEvent: { create: ReturnType<typeof vi.fn> }
} {
  return {
    idempotencyRecord: {
      create: vi.fn(),
      update: vi.fn(),
    },
    mutationLedgerEvent: {
      create: vi.fn().mockResolvedValue({ id: 'ledger_123' }),
    },
    ...tx,
  }
}

function pendingProposal(overrides: Record<string, unknown> = {}) {
  return {
    id: 'proposal_123',
    planId: PLAN_ID,
    userId: USER_ID,
    status: 'PENDING',
    reason: 'Schedule changed',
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
    plan: { id: PLAN_ID, userId: USER_ID, currentVersion: 3 },
    ...overrides,
  }
}

function planSnapshot() {
  return {
    id: PLAN_ID,
    userId: USER_ID,
    name: 'Full Body Beginner',
    description: 'Starter plan',
    weeksTotal: 4,
    daysPerWeek: 3,
    currentWeek: 1,
    currentVersion: 4,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    sessions: [
      {
        id: 'session_1',
        planId: PLAN_ID,
        name: 'Lower Body A',
        dayIndex: 2,
        estimatedMinutes: 40,
        focusAreas: ['legs'],
        createdAt: new Date(),
        updatedAt: new Date(),
        exercises: [],
      },
    ],
  }
}

describe('shared tool core services', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue(null)
  })

  test('recommendToday derives the user from auth and does not mutate state', async () => {
    mockAuthenticatedUser()
    vi.mocked(getRecommendation).mockResolvedValue({
      type: 'rest',
      estimatedMinutes: 0,
      rationale: 'Rest today.',
    })

    const result = await recommendToday({
      authId: USER_AUTH_ID,
      timeAvailable: 30,
      energyLevel: 'NORMAL',
    })

    expect(result.type).toBe('rest')
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { authId: USER_AUTH_ID },
    })
    expect(getRecommendation).toHaveBeenCalledWith({
      userId: USER_ID,
      timeAvailable: 30,
      energyLevel: 'NORMAL',
    })
    expect(prisma.workoutLog.create).not.toHaveBeenCalled()
    expect(prisma.plan.update).not.toHaveBeenCalled()
    expect(prisma.planChangeProposal.create).not.toHaveBeenCalled()
  })

  test('logSet stores canonical kg and scopes workout lookup to the authenticated owner', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue({
      id: 'workout_123',
      userId: USER_ID,
      planId: PLAN_ID,
      sessionId: 'session_123',
      startedAt: new Date(),
      completedAt: null,
      energyLevel: null,
      timeAvailable: null,
      displayWeightUnitAtStart: DisplayWeightUnit.LBS,
      exerciseLogs: [],
      feeling: null,
      notes: null,
      createdAt: new Date(),
        }),
        update: vi.fn().mockResolvedValue({ id: 'workout_123' }),
      },
    })
    mockTransaction(mockTx)

    await logSet({
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_log_1',
      workoutId: 'workout_123',
      exerciseId: 'exercise_123',
      setNumber: 1,
      status: 'done',
      reps: 8,
      weight: 110,
    })

    expect(mockTx.workoutLog.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'workout_123',
        userId: USER_ID,
      },
    })
    expect(mockTx.workoutLog.update).toHaveBeenCalledWith({
      where: { id: 'workout_123' },
      data: {
        exerciseLogs: [
          {
            exerciseId: 'exercise_123',
            sets: [
              expect.objectContaining({
                status: 'done',
                reps: 8,
                weightKg: expect.closeTo(49.895, 3),
              }),
            ],
          },
        ],
      },
    })
    expect(mockTx.mutationLedgerEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER_ID,
        operation: 'workout.log_set',
        toolName: 'tools.workouts.log_set',
        capability: 'workout:log',
        idempotencyKey: 'idem_log_1',
      }),
    })
  })

  test('logSet locks the workout row and keeps an out-of-order set instead of failing', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workout_123' }]),
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'workout_123',
          userId: USER_ID,
          planId: PLAN_ID,
          sessionId: 'session_123',
          startedAt: new Date(),
          completedAt: null,
          displayWeightUnitAtStart: DisplayWeightUnit.LBS,
          exerciseLogs: [],
        }),
        update: vi.fn().mockResolvedValue({ id: 'workout_123' }),
      },
    })
    mockTransaction(mockTx)

    await logSet({ authId: USER_AUTH_ID, idempotencyKey: 'idem_gap', workoutId: 'workout_123', exerciseId: 'exercise_123', setNumber: 3, status: 'done', reps: 8, weight: 110 })

    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1)
    const written = vi.mocked(mockTx.workoutLog.update).mock.calls[0][0].data.exerciseLogs[0].sets
    expect(written).toHaveLength(3)
    expect(written[0]).toBeNull()
    expect(written[1]).toBeNull()
    expect(written[2]).toEqual(expect.objectContaining({ reps: 8 }))
  })

  test('logSet saves a bodyweight set sent without a weight as 0 kg', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workout_123' }]),
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'workout_123',
          userId: USER_ID,
          planId: PLAN_ID,
          sessionId: 'session_123',
          startedAt: new Date(),
          completedAt: null,
          displayWeightUnitAtStart: DisplayWeightUnit.LBS,
          exerciseLogs: [],
        }),
        update: vi.fn().mockResolvedValue({ id: 'workout_123' }),
      },
    })
    mockTransaction(mockTx)

    await logSet({ authId: USER_AUTH_ID, idempotencyKey: 'idem_bw', workoutId: 'workout_123', exerciseId: 'ex_bird_dog', setNumber: 1, status: 'done', reps: 8, unit: DisplayWeightUnit.LBS })

    const written = vi.mocked(mockTx.workoutLog.update).mock.calls[0][0].data.exerciseLogs[0].sets
    expect(written[0]).toEqual(expect.objectContaining({ reps: 8, weightKg: 0, status: 'done' }))
  })

  test('logSet replays the original result for the same idempotency key and request', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'workout_123',
          userId: USER_ID,
          planId: PLAN_ID,
          sessionId: 'session_123',
          startedAt: new Date(),
          completedAt: null,
          energyLevel: null,
          timeAvailable: null,
          displayWeightUnitAtStart: DisplayWeightUnit.LBS,
          exerciseLogs: [],
          feeling: null,
          notes: null,
          createdAt: new Date(),
        }),
        update: vi.fn().mockResolvedValue({ id: 'workout_123' }),
      },
    })
    mockTransaction(mockTx)

    const input = {
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_log_replay',
      workoutId: 'workout_123',
      exerciseId: 'exercise_123',
      setNumber: 1,
      status: 'done' as const,
      reps: 8,
      weightKg: 50,
    }

    const firstResult = await logSet(input)
    const createCall = mockTx.idempotencyRecord.create.mock.calls[0][0] as {
      data: { requestHash: string }
    }

    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue({
      id: 'idem_record_1',
      userId: USER_ID,
      key: 'idem_log_replay',
      operation: 'workout.log_set',
      requestHash: createCall.data.requestHash,
      request: {},
      result: JSON.parse(JSON.stringify(firstResult)),
      ledgerEventId: 'ledger_123',
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const replay = await logSet(input)

    expect(replay).toEqual(JSON.parse(JSON.stringify(firstResult)))
    expect(mockTx.workoutLog.update).toHaveBeenCalledTimes(1)
    expect(mockTx.mutationLedgerEvent.create).toHaveBeenCalledTimes(1)
  })

  test('logSet rejects conflicting reuse of an idempotency key', async () => {
    mockAuthenticatedUser()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue({
      id: 'idem_record_1',
      userId: USER_ID,
      key: 'idem_conflict',
      operation: 'workout.log_set',
      requestHash: 'different-request',
      request: {},
      result: { success: true },
      ledgerEventId: 'ledger_123',
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    await expect(
      logSet({
        authId: USER_AUTH_ID,
        idempotencyKey: 'idem_conflict',
        workoutId: 'workout_123',
        exerciseId: 'exercise_123',
        setNumber: 1,
        status: 'done',
        reps: 8,
        weightKg: 50,
      })
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
      status: 409,
      details: { field: 'idempotencyKey' },
    } satisfies Partial<ServiceError>)

    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('logSet rejects idempotency key reuse across operations', async () => {
    mockAuthenticatedUser()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue({
      id: 'idem_record_1',
      userId: USER_ID,
      key: 'idem_wrong_operation',
      operation: 'workout.complete',
      requestHash: 'same-request-is-not-enough',
      request: {},
      result: { success: true },
      ledgerEventId: 'ledger_123',
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    await expect(
      logSet({
        authId: USER_AUTH_ID,
        idempotencyKey: 'idem_wrong_operation',
        workoutId: 'workout_123',
        exerciseId: 'exercise_123',
        setNumber: 1,
        status: 'done',
        reps: 8,
        weightKg: 50,
      })
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
      status: 409,
      details: {
        field: 'idempotencyKey',
        existingOperation: 'workout.complete',
        requestedOperation: 'workout.log_set',
      },
    } satisfies Partial<ServiceError>)

    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('proposePlanChange hashes the caller request instead of time-derived defaults', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      plan: {
        findFirst: vi.fn().mockResolvedValue({
          id: PLAN_ID,
          userId: USER_ID,
          currentVersion: 3,
        }),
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

    await proposePlanChange({
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_propose_default_expiry',
      planId: PLAN_ID,
      reason: 'Schedule changed.',
    })

    expect(mockTx.idempotencyRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        request: {
          planId: PLAN_ID,
          reason: 'Schedule changed.',
        },
      }),
    })
  })

  test('correctSet changes the effective set while preserving the previous value', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue({
      id: 'workout_123',
      userId: USER_ID,
      planId: PLAN_ID,
      sessionId: 'session_123',
      startedAt: new Date(),
      completedAt: null,
      energyLevel: null,
      timeAvailable: null,
      displayWeightUnitAtStart: DisplayWeightUnit.LBS,
      exerciseLogs: [
        {
          exerciseId: 'exercise_123',
          sets: [
            {
              status: 'done',
              reps: 5,
              weightKg: 45,
              loggedAt: '2026-05-05T10:00:00.000Z',
            },
          ],
        },
      ],
      feeling: null,
      notes: null,
      createdAt: new Date(),
        }),
        update: vi.fn().mockResolvedValue({ id: 'workout_123' }),
      },
    })
    mockTransaction(mockTx)

    const result = await correctSet({
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_correct_1',
      workoutId: 'workout_123',
      exerciseId: 'exercise_123',
      setNumber: 1,
      status: 'done',
      reps: 8,
      weightKg: 50,
      reason: 'Logged the wrong reps.',
    })

    expect(result.set.reps).toBe(8)
    expect(result.set.weightKg).toBe(50)
    expect(result.set.corrections?.[0]).toEqual(
      expect.objectContaining({
        correctedBy: 'user',
        correctionSource: 'api',
        reason: 'Logged the wrong reps.',
        previous: expect.objectContaining({
          reps: 5,
          weightKg: 45,
        }),
      })
    )
    expect(mockTx.mutationLedgerEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        operation: 'workout.correct_set',
        capability: 'workout:correct',
        correctionOf: {
          exerciseId: 'exercise_123',
          loggedAt: '2026-05-05T10:00:00.000Z',
          setNumber: 1,
          workoutId: 'workout_123',
        },
      }),
    })
  })

  test('approvePlanChange applies move_session, creates a snapshot, and marks the proposal approved', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(pendingProposal()),
        update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          ...pendingProposal(),
          ...args.data,
        })),
      },
      session: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: 'session_move', dayIndex: 1 })
          .mockResolvedValueOnce({ id: 'session_displaced', dayIndex: 2 }),
        update: vi.fn(),
      },
      plan: {
        update: vi.fn(),
        findUnique: vi.fn().mockResolvedValue(planSnapshot()),
      },
      planVersion: { create: vi.fn() },
    })
    mockTransaction(mockTx)

    const result = await approvePlanChange({
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_approve_1',
      planId: PLAN_ID,
      proposalId: 'proposal_123',
      approvedBy: 'user',
      approvalSource: 'mobile',
    })

    expect(mockTx.session.update).toHaveBeenCalledWith({
      where: { id: 'session_displaced' },
      data: { dayIndex: 1 },
    })
    expect(mockTx.session.update).toHaveBeenCalledWith({
      where: { id: 'session_move' },
      data: { dayIndex: 2 },
    })
    expect(mockTx.plan.update).toHaveBeenCalledWith({
      where: { id: PLAN_ID },
      data: { currentVersion: 4 },
    })
    expect(mockTx.planVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        planId: PLAN_ID,
        versionNumber: 4,
        changeReason: 'Move session 1 to session 2.',
        changedBy: 'user',
      }),
    })
    expect(result.status).toBe('APPROVED')
    expect(result.approvalSource).toBe('mobile')
  })

  test('approvePlanChange rejects stale proposals with a structured service error', async () => {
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

    await expect(
      approvePlanChange({
        authId: USER_AUTH_ID,
        idempotencyKey: 'idem_stale_1',
        planId: PLAN_ID,
        proposalId: 'proposal_123',
      })
    ).rejects.toMatchObject({
      code: 'STALE_PROPOSAL',
      status: 409,
      details: {
        proposalId: 'proposal_123',
        fromVersion: 3,
        currentVersion: 4,
      },
    } satisfies Partial<ServiceError>)
  })

  test('approvePlanChange rejects expired proposals with a structured service error', async () => {
    mockAuthenticatedUser()
    const mockTx = idempotencyTx({
      planChangeProposal: {
        findFirst: vi.fn().mockResolvedValue(
          pendingProposal({
            expiresAt: new Date(Date.now() - 60_000),
          })
        ),
        update: vi.fn().mockResolvedValue(pendingProposal({ status: 'EXPIRED' })),
      },
    })
    mockTransaction(mockTx)

    await expect(
      approvePlanChange({
        authId: USER_AUTH_ID,
        idempotencyKey: 'idem_expired_1',
        planId: PLAN_ID,
        proposalId: 'proposal_123',
      })
    ).rejects.toMatchObject({
      code: 'EXPIRED_PROPOSAL',
      status: 409,
      details: { proposalId: 'proposal_123' },
    } satisfies Partial<ServiceError>)
  })

  test('rollbackPlan restores plan and session state from a version snapshot', async () => {
    mockAuthenticatedUser()
    const snapshot = {
      name: 'Restored Plan',
      description: 'Restored description',
      weeksTotal: 4,
      daysPerWeek: 3,
      currentWeek: 2,
      isActive: true,
      sessions: [
        {
          id: 'session_restore',
          name: 'Restored Session',
          dayIndex: 0,
          estimatedMinutes: 35,
          focusAreas: ['push'],
          exercises: [
            {
              id: 'se_restore',
              exerciseId: 'exercise_restore',
              order: 0,
              sets: 3,
              repsMin: 8,
              repsMax: 10,
              restSeconds: 90,
              suggestedWeightKg: 20,
              notes: null,
            },
          ],
        },
      ],
    }
    const mockTx = idempotencyTx({
      planVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'version_1',
          planId: PLAN_ID,
          versionNumber: 1,
          snapshot,
        }),
        create: vi.fn(),
      },
      plan: {
        findFirst: vi.fn().mockResolvedValue({ id: PLAN_ID, currentVersion: 3 }),
        update: vi.fn(),
        findUnique: vi.fn().mockResolvedValue({ ...snapshot, id: PLAN_ID, currentVersion: 4 }),
      },
      session: { upsert: vi.fn() },
      sessionExercise: { deleteMany: vi.fn(), upsert: vi.fn() },
    })
    mockTransaction(mockTx)

    const result = await rollbackPlan({
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_rollback_1',
      planId: PLAN_ID,
      toVersion: 1,
    })

    expect(mockTx.plan.update).toHaveBeenCalledWith({
      where: { id: PLAN_ID },
      data: expect.objectContaining({
        name: 'Restored Plan',
        currentWeek: 2,
        currentVersion: 4,
      }),
    })
    expect(mockTx.session.upsert).toHaveBeenCalledWith({
      where: { id: 'session_restore' },
      update: expect.objectContaining({ dayIndex: 0, estimatedMinutes: 35 }),
      create: expect.objectContaining({ id: 'session_restore', planId: PLAN_ID }),
    })
    expect(mockTx.sessionExercise.deleteMany).toHaveBeenCalledWith({
      where: {
        sessionId: 'session_restore',
        id: { notIn: ['se_restore'] },
      },
    })
    expect(mockTx.sessionExercise.upsert).toHaveBeenCalledWith({
      where: { id: 'se_restore' },
      update: expect.objectContaining({ repsMin: 8, suggestedWeightKg: 20 }),
      create: expect.objectContaining({ id: 'se_restore', sessionId: 'session_restore' }),
    })
    expect(mockTx.planVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        planId: PLAN_ID,
        versionNumber: 4,
        changeReason: 'Rollback to version 1',
      }),
    })
    expect(result.currentVersion).toBe(4)
    expect(result.restoredFromVersion).toBe(1)
  })

  test('rollbackPlan removes all current session exercises when snapshot session has none', async () => {
    mockAuthenticatedUser()
    const snapshot = {
      name: 'Restored Plan',
      description: null,
      weeksTotal: 4,
      daysPerWeek: 3,
      currentWeek: 1,
      isActive: true,
      sessions: [
        {
          id: 'session_empty',
          name: 'Empty Restored Session',
          dayIndex: 0,
          estimatedMinutes: 30,
          focusAreas: [],
          exercises: [],
        },
      ],
    }
    const mockTx = idempotencyTx({
      planVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'version_1',
          planId: PLAN_ID,
          versionNumber: 1,
          snapshot,
        }),
        create: vi.fn(),
      },
      plan: {
        findFirst: vi.fn().mockResolvedValue({ id: PLAN_ID, currentVersion: 3 }),
        update: vi.fn(),
        findUnique: vi.fn().mockResolvedValue({ ...snapshot, id: PLAN_ID, currentVersion: 4 }),
      },
      session: { upsert: vi.fn() },
      sessionExercise: { deleteMany: vi.fn(), upsert: vi.fn() },
    })
    mockTransaction(mockTx)

    await rollbackPlan({
      authId: USER_AUTH_ID,
      idempotencyKey: 'idem_rollback_empty_1',
      planId: PLAN_ID,
      toVersion: 1,
    })

    expect(mockTx.sessionExercise.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'session_empty' },
    })
    expect(mockTx.sessionExercise.upsert).not.toHaveBeenCalled()
  })

  test('startWorkout starts a fresh workout when the replayed one was discarded', async () => {
    mockAuthenticatedUser()
    vi.mocked(prisma.idempotencyRecord.findUnique)
      .mockResolvedValueOnce({
        operation: 'workout.start',
        requestHash: createHash('sha256').update(JSON.stringify({ actor: 'user', channel: 'app', sessionId: 'session_1' })).digest('hex'),
        result: { workoutId: 'gone_workout' },
      } as never)
      .mockResolvedValueOnce(null)
    vi.mocked(prisma.workoutLog.findFirst).mockResolvedValueOnce(null)
    const mockTx = idempotencyTx({
      session: { findFirst: vi.fn().mockResolvedValue({ id: 'session_1', planId: PLAN_ID }) },
      workoutLog: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({ id: 'new_workout', planId: PLAN_ID, sessionId: 'session_1' }) },
    })
    mockTransaction(mockTx)

    const input = { authId: USER_AUTH_ID, sessionId: 'session_1', idempotencyKey: 'start-session_1-2026-11-29', actor: 'user', channel: 'app' }
    const result = await startWorkout(input)

    expect(prisma.idempotencyRecord.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, key: 'start-session_1-2026-11-29' },
    })
    expect(result.workoutId).toBe('new_workout')
  })

  test('a retried start that now carries the offline start time replays, not conflicts', async () => {
    mockAuthenticatedUser()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValueOnce({
      operation: 'workout.start',
      requestHash: createHash('sha256').update(JSON.stringify({ actor: 'user', channel: 'app', sessionId: 'session_1' })).digest('hex'),
      result: { workoutId: 'open_workout' },
    } as never)
    vi.mocked(prisma.workoutLog.findFirst).mockResolvedValueOnce({ id: 'open_workout' } as never)

    const input = { authId: USER_AUTH_ID, sessionId: 'session_1', idempotencyKey: 'start-session_1-2026-12-02', actor: 'user', channel: 'app', startedAt: '2026-12-02T23:10:00Z' }
    const result = await startWorkout(input)

    expect(result.workoutId).toBe('open_workout')
  })
})

describe('recoveredStart', () => {
  const now = new Date('2026-11-29T20:00:00Z')
  test('keeps a real start time from the last day', () => {
    expect(recoveredStart('2026-11-29T18:55:00Z', now)?.toISOString()).toBe('2026-11-29T18:55:00.000Z')
  })
  test('ignores missing, bad, future and stale times', () => {
    expect(recoveredStart(undefined, now)).toBeNull()
    expect(recoveredStart('nope', now)).toBeNull()
    expect(recoveredStart('2026-11-29T21:00:00Z', now)).toBeNull()
    expect(recoveredStart('2026-11-27T18:00:00Z', now)).toBeNull()
  })
})

describe('startWorkout keeps one workout open at a time', () => {
  const openRow = (over: Record<string, unknown>) => ({
    id: 'open_1',
    planId: PLAN_ID,
    sessionId: 'session_push',
    startedAt: new Date('2026-12-02T23:10:00Z'),
    exerciseLogs: [{ exerciseId: 'ex_bench', sets: [{ status: 'done', reps: 8, weightKg: 60 }] }],
    session: { name: 'Push' },
    ...over,
  })
  function setup(open: unknown[]) {
    mockAuthenticatedUser()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.workoutLog.findFirst).mockImplementation((async (args: { where: { id: string } }) => ({ id: args.where.id })) as never)
    const mockTx = idempotencyTx({
      session: { findFirst: vi.fn().mockResolvedValue({ id: 'session_legs', planId: PLAN_ID }) },
      workoutLog: {
        findMany: vi.fn().mockResolvedValue(open),
        deleteMany: vi.fn(),
        findUniqueOrThrow: vi.fn().mockImplementation(async (args: { where: { id: string } }) => ({ id: args.where.id, planId: PLAN_ID, sessionId: 'session_legs' })),
        create: vi.fn().mockResolvedValue({ id: 'new_workout', planId: PLAN_ID, sessionId: 'session_legs' }),
      },
    })
    mockTransaction(mockTx)
    return mockTx
  }
  const input = { authId: USER_AUTH_ID, sessionId: 'session_legs', idempotencyKey: 'start-legs', actor: 'user', channel: 'app' }

  test('refuses while another session has sets logged, saying which', async () => {
    const tx = setup([openRow({})])
    await expect(startWorkout(input)).rejects.toMatchObject({
      code: 'WORKOUT_IN_PROGRESS',
      status: 409,
      details: expect.objectContaining({ workoutId: 'open_1', sessionId: 'session_push', sessionName: 'Push', sets: 1 }),
    })
    expect(tx.workoutLog.create).not.toHaveBeenCalled()
  })

  test('picks up the open workout of the same session instead of starting another', async () => {
    const tx = setup([openRow({ id: 'open_legs', sessionId: 'session_legs', session: { name: 'Legs' } })])
    const result = await startWorkout(input)
    expect(result.workoutId).toBe('open_legs')
    expect(result.resumed).toBe(true)
    expect(tx.workoutLog.create).not.toHaveBeenCalled()
  })

  test('removes empty ghost workouts and starts fresh', async () => {
    const tx = setup([openRow({ id: 'ghost', exerciseLogs: [] }), openRow({ id: 'ghost2', exerciseLogs: [{ exerciseId: 'ex', sets: [null] }] })])
    const result = await startWorkout(input)
    expect(tx.workoutLog.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['ghost', 'ghost2'] } } })
    expect(result.workoutId).toBe('new_workout')
  })

  test('a warm-up alone counts as logged', async () => {
    setup([openRow({ exerciseLogs: [{ exerciseId: 'ex_bench', sets: [], extraSets: [{ kind: 'warmup', reps: 10, weightKg: 20 }] }] })])
    await expect(startWorkout(input)).rejects.toMatchObject({ code: 'WORKOUT_IN_PROGRESS' })
  })
})

describe('exercise logs per plan row', () => {
  test('an exercise listed twice keeps a log per row', () => {
    const logs: { exerciseId: string; slot?: string; sets: unknown[] }[] = []
    getOrCreateExerciseLog(logs as never, 'ex_bench', 'row_heavy').sets.push('a')
    getOrCreateExerciseLog(logs as never, 'ex_bench', 'row_backoff').sets.push('b')
    expect(logs).toEqual([
      { exerciseId: 'ex_bench', slot: 'row_heavy', sets: ['a'] },
      { exerciseId: 'ex_bench', slot: 'row_backoff', sets: ['b'] },
    ])
    expect(findExerciseLog(logs as never, 'ex_bench', 'row_backoff')?.sets).toEqual(['b'])
  })

  test('a log written before rows existed is claimed by the first row, and old apps still find it', () => {
    const logs = [{ exerciseId: 'ex_bench', sets: ['old'] }]
    expect(getOrCreateExerciseLog(logs as never, 'ex_bench', 'row_heavy').sets).toEqual(['old'])
    expect(logs[0]).toEqual({ exerciseId: 'ex_bench', slot: 'row_heavy', sets: ['old'] })
    expect(findExerciseLog(logs as never, 'ex_bench')?.sets).toEqual(['old'])
    expect(findExerciseLog(logs as never, 'ex_bench', 'row_backoff')).toBeUndefined()
  })

  test('logSet writes the row it was given', async () => {
    mockAuthenticatedUser()
    vi.mocked(prisma.idempotencyRecord.findUnique).mockResolvedValue(null)
    const mockTx = idempotencyTx({
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workout_123' }]),
      workoutLog: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'workout_123', userId: USER_ID, planId: PLAN_ID, sessionId: 'session_123', startedAt: new Date(), completedAt: null,
          displayWeightUnitAtStart: DisplayWeightUnit.KG,
          exerciseLogs: [{ exerciseId: 'ex_bench', slot: 'row_heavy', sets: [{ status: 'done', reps: 5, weightKg: 100 }] }],
        }),
        update: vi.fn().mockResolvedValue({ id: 'workout_123' }),
      },
    })
    mockTransaction(mockTx)
    await logSet({ authId: USER_AUTH_ID, idempotencyKey: 'idem_slot', workoutId: 'workout_123', exerciseId: 'ex_bench', slot: 'row_backoff', setNumber: 1, status: 'done', reps: 10, weight: 70, unit: DisplayWeightUnit.KG })
    const written = vi.mocked(mockTx.workoutLog.update).mock.calls[0][0].data.exerciseLogs
    expect(written).toHaveLength(2)
    expect(written[0].sets).toHaveLength(1)
    expect(written[1]).toEqual(expect.objectContaining({ exerciseId: 'ex_bench', slot: 'row_backoff' }))
    expect(written[1].sets[0]).toEqual(expect.objectContaining({ reps: 10, weightKg: 70 }))
  })
})

describe('setTime', () => {
  const start = new Date('2026-12-03T14:00:00Z')
  const now = new Date('2026-12-03T15:00:00Z')
  test('keeps the phone time for a set sent late', () => {
    expect(setTime('2026-12-03T14:20:00Z', start, now)).toBe('2026-12-03T14:20:00.000Z')
  })
  test('never before the workout started or after now', () => {
    expect(setTime('2026-12-03T13:00:00Z', start, now)).toBe(start.toISOString())
    expect(setTime('2026-12-04T09:00:00Z', start, now)).toBe(now.toISOString())
  })
  test('no time, or a bad one, is now', () => {
    expect(setTime(undefined, start, now)).toBe(now.toISOString())
    expect(setTime('soon', start, now)).toBe(now.toISOString())
  })
})

describe('completionTime', () => {
  const start = new Date('2026-12-03T18:00:00Z')
  const now = new Date('2026-12-03T21:00:00Z')
  it('uses the end the phone saw when the workout was saved later', () => {
    expect(completionTime(new Date('2026-12-03T19:05:00Z'), start, now).toISOString()).toBe('2026-12-03T19:05:00.000Z')
  })
  it('falls back to now for a missing, future, pre-start or broken time', () => {
    expect(completionTime(undefined, start, now)).toBe(now)
    expect(completionTime(new Date('2026-12-03T22:00:00Z'), start, now)).toBe(now)
    expect(completionTime(new Date('2026-12-03T17:00:00Z'), start, now)).toBe(now)
    expect(completionTime(new Date('nope'), start, now)).toBe(now)
  })
})
