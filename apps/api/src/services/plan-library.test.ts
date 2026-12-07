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
    plan: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    sessionExercise: { findMany: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { prisma } from '../db/client'
import { activatePlan, createBlankPlan, duplicatePlan, setTargets } from './plan-library'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
  vi.mocked(prisma.$transaction).mockImplementation(((arg: unknown) =>
    typeof arg === 'function' ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as unknown[])) as never)
  tx.plan.create.mockResolvedValue({ id: 'p-new' })
  tx.session.create.mockImplementation(async ({ data }: { data: { dayIndex: number } }) => ({ id: `s${data.dayIndex}` }))
  tx.plan.findUnique.mockResolvedValue({ id: 'p-new', sessions: [] })
  tx.exercise.findMany.mockResolvedValue([{ id: 'ex' }])
})

describe('plan library', () => {
  it('starts a blank plan with the chosen number of days and makes it the only active plan', async () => {
    await expect(createBlankPlan('auth', { name: '  Summer  ', days: 3 })).resolves.toEqual({ planId: 'p-new' })
    expect(tx.plan.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', isActive: true }, data: { isActive: false } })
    expect(tx.plan.create.mock.calls[0][0].data).toMatchObject({ name: 'Summer', daysPerWeek: 3, isActive: true })
    expect(tx.session.create).toHaveBeenCalledTimes(3)
    expect(tx.planVersion.create.mock.calls[0][0].data).toMatchObject({ versionNumber: 1, changeReason: 'Started from scratch' })
  })

  it('refuses a blank name or an impossible number of days', async () => {
    await expect(createBlankPlan('auth', { name: ' ', days: 3 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(createBlankPlan('auth', { name: 'X', days: 0 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(createBlankPlan('auth', { name: 'X', days: 8 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('copies every day and exercise, keeping custom names and supersets', async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue({
      id: 'p1', name: 'Mine', description: null, goal: null, weeksTotal: 8, daysPerWeek: 1, scheduleMode: 'FIXED', weekStartsOn: 5,
      guidance: null, progressionRules: null, milestones: null,
      sessions: [{ name: 'Push', dayIndex: 0, weekday: 5, kind: 'TRAINING', subtitle: null, note: null, options: null, estimatedMinutes: 60, focusAreas: [],
        exercises: [{ exerciseId: 'ex', alternativeExerciseId: null, order: 0, customName: 'My press', sets: 3, repsMin: 8, repsMax: 10, restSeconds: 90, perSide: false, amrap: false, section: null, supersetGroup: 'S1', suggestedWeightKg: null, notes: null }] }],
    } as never)
    await duplicatePlan('auth', 'p1')
    expect(tx.plan.create.mock.calls[0][0].data).toMatchObject({ name: 'Mine (copy)', weekStartsOn: 5, isActive: true })
    expect(tx.sessionExercise.create.mock.calls[0][0].data).toMatchObject({ customName: 'My press', supersetGroup: 'S1', sessionId: 's0' })
  })

  it("won't copy or switch to someone else's plan", async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue(null)
    await expect(duplicatePlan('auth', 'other')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(activatePlan('auth', 'other')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('a saved plan never trained starts at week 1 when it is switched to', async () => {
    vi.mocked(prisma.plan.findFirst).mockResolvedValue({ id: 'p2', weekStartsOn: 5, _count: { workoutLogs: 0 } } as never)
    await expect(activatePlan('auth', 'p2')).resolves.toEqual({ planId: 'p2' })
    const data = vi.mocked(prisma.plan.update).mock.calls[0][0].data as { isActive: boolean; currentWeek: number; startsOn: Date }
    expect(data).toMatchObject({ isActive: true, currentWeek: 1 })
    expect(data.startsOn.getDay()).toBe(6)

    vi.mocked(prisma.plan.update).mockClear()
    vi.mocked(prisma.plan.findFirst).mockResolvedValue({ id: 'p3', weekStartsOn: 0, _count: { workoutLogs: 4 } } as never)
    await activatePlan('auth', 'p3')
    expect(vi.mocked(prisma.plan.update).mock.calls[0][0].data).toEqual({ isActive: true })
  })

  it('sets next-time weights only on exercises in the person\'s own plan', async () => {
    vi.mocked(prisma.sessionExercise.findMany).mockResolvedValue([{ id: 'se1' }] as never)
    await expect(setTargets('auth', 'p1', [{ sessionExerciseId: 'se1', weightKg: 24.95 }])).resolves.toEqual({ updated: 1, skipped: 0 })
    expect(vi.mocked(prisma.sessionExercise.findMany).mock.calls[0][0]).toMatchObject({
      where: { id: { in: ['se1'] }, session: { planId: 'p1', plan: { userId: 'u1' } } },
    })
    expect(prisma.sessionExercise.update).toHaveBeenCalledWith({ where: { id: 'se1' }, data: { suggestedWeightKg: 24.95 } })

    vi.mocked(prisma.sessionExercise.update).mockClear()
    vi.mocked(prisma.sessionExercise.findMany).mockResolvedValue([] as never)
    await expect(setTargets('auth', 'p1', [{ sessionExerciseId: 'theirs', weightKg: 50 }])).resolves.toEqual({ updated: 0, skipped: 1 })
    expect(prisma.sessionExercise.update).not.toHaveBeenCalled()
  })

  it('skips a row removed from the plan during the workout and saves the rest', async () => {
    vi.mocked(prisma.sessionExercise.update).mockClear()
    vi.mocked(prisma.sessionExercise.findMany).mockResolvedValue([{ id: 'se1' }] as never)
    await expect(
      setTargets('auth', 'p1', [{ sessionExerciseId: 'se1', weightKg: 40 }, { sessionExerciseId: 'removed', weightKg: 30 }]),
    ).resolves.toEqual({ updated: 1, skipped: 1 })
    expect(prisma.sessionExercise.update).toHaveBeenCalledTimes(1)
    expect(prisma.sessionExercise.update).toHaveBeenCalledWith({ where: { id: 'se1' }, data: { suggestedWeightKg: 40 } })
  })
})
