import { beforeEach, describe, expect, it, vi } from 'vitest'

const tx = {
  plan: { updateMany: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
  session: { create: vi.fn() },
  sessionExercise: { create: vi.fn() },
  planVersion: { create: vi.fn() },
  exercise: { findMany: vi.fn() },
}

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    plan: { findFirst: vi.fn() },
    planShare: { findFirst: vi.fn(), create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    planVersion: { findUnique: vi.fn() },
    exercise: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { prisma } from '../db/client'
import { copySharedPlan, getSharedPlan, revokeShares, sharePlan } from './plan-share'

const snapshot = {
  name: 'Push Pull Legs',
  goal: 'Strength',
  weeksTotal: 8,
  daysPerWeek: 3,
  scheduleMode: 'FIXED',
  weekStartsOn: 5,
  sessions: [
    {
      name: 'Pull', dayIndex: 1, weekday: 6, kind: 'TRAINING', estimatedMinutes: 60, focusAreas: [],
      exercises: [
        { exerciseId: 'row', order: 1, customName: null, sets: 3, repsMin: 8, repsMax: 10, restSeconds: 90, suggestedWeightKg: 40, notes: 'slow' },
        { exerciseId: 'gone', order: 0, sets: 3, repsMin: 8, repsMax: 10, restSeconds: 90 },
      ],
    },
    { name: 'Push', dayIndex: 0, weekday: 5, kind: 'TRAINING', exercises: [{ exerciseId: 'bench', order: 0, customName: 'My bench', sets: 5, repsMin: 5, repsMax: 5, restSeconds: 180 }] },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
  vi.mocked(prisma.$transaction).mockImplementation(((fn: (t: typeof tx) => unknown) => fn(tx)) as never)
  vi.mocked(prisma.planShare.findUnique).mockResolvedValue({ planId: 'p1', versionNumber: 4, revokedAt: null } as never)
  vi.mocked(prisma.planVersion.findUnique).mockResolvedValue({ snapshot } as never)
  vi.mocked(prisma.exercise.findMany).mockResolvedValue([{ id: 'row', name: 'Dumbbell Row' }, { id: 'bench', name: 'Bench Press' }] as never)
  tx.exercise.findMany.mockResolvedValue([{ id: 'row' }, { id: 'bench' }])
  tx.plan.create.mockResolvedValue({ id: 'p-new' })
  tx.session.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({ id: `s-${data.name}` }))
  tx.plan.findUnique.mockResolvedValue({ id: 'p-new', sessions: [] })
})

describe('sharePlan', () => {
  it('reuses the link for the current version, or makes one', async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue({ id: 'p1', currentVersion: 4 } as never)
    vi.mocked(prisma.planShare.findFirst).mockResolvedValueOnce({ token: 'existing' } as never)
    await expect(sharePlan('auth', 'p1')).resolves.toEqual({ token: 'existing' })

    vi.mocked(prisma.planShare.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.planShare.create).mockImplementation((async ({ data }: { data: { token: string } }) => ({ token: data.token })) as never)
    const made = await sharePlan('auth', 'p1')
    expect(made.token).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(vi.mocked(prisma.planShare.create).mock.calls[0][0]).toMatchObject({ data: { planId: 'p1', userId: 'u1', versionNumber: 4 } })
  })

  it("won't share or stop someone else's plan", async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue(null)
    await expect(sharePlan('auth', 'theirs')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(revokeShares('auth', 'theirs')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('getSharedPlan', () => {
  it('shows the days in order with exercise names, and nothing personal', async () => {
    const plan = await getSharedPlan('tok')
    expect(plan.sessions.map((s) => s.name)).toEqual(['Push', 'Pull'])
    expect(plan.sessions[0].exercises[0].name).toBe('My bench')
    expect(plan.sessions[1].exercises).toEqual([expect.objectContaining({ name: 'Dumbbell Row', sets: 3 })])
    expect(JSON.stringify(plan)).not.toMatch(/suggestedWeightKg|slow|userId/)
  })

  it('treats a stopped link as gone', async () => {
    vi.mocked(prisma.planShare.findUnique).mockResolvedValue({ planId: 'p1', versionNumber: 4, revokedAt: new Date() } as never)
    await expect(getSharedPlan('tok')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('copySharedPlan', () => {
  it('copies into the reader’s plans without the sharer’s weights, skipping missing exercises', async () => {
    await expect(copySharedPlan('auth', 'tok')).resolves.toEqual({ planId: 'p-new', skipped: 1 })
    expect(tx.plan.create.mock.calls[0][0].data).toMatchObject({ userId: 'u1', name: 'Push Pull Legs', weekStartsOn: 5, isActive: true })
    expect(tx.sessionExercise.create).toHaveBeenCalledTimes(2)
    expect(tx.sessionExercise.create.mock.calls.map((c) => c[0].data)).toEqual(
      expect.arrayContaining([expect.objectContaining({ exerciseId: 'row', suggestedWeightKg: null, notes: 'slow' })]),
    )
    expect(tx.planVersion.create.mock.calls[0][0].data).toMatchObject({ changeReason: 'Copied from a shared link' })
  })
})
