import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: { user: { findUnique: vi.fn() }, workoutLog: { findMany: vi.fn(), findFirst: vi.fn() }, exercise: { findMany: vi.fn() } },
}))

import { prisma } from '../db/client'
import { progressSummary, workoutDetail } from './progress'

const day = 86_400_000
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
})

describe('progressSummary', () => {
  it('totals every finished workout and lists only the recent ones, working sets only', async () => {
    const now = Date.now()
    vi.mocked(prisma.workoutLog.findMany).mockResolvedValue([
      { id: 'w2', sessionId: 's1', startedAt: new Date(now - day), completedAt: new Date(now - day + 50 * 60_000), feeling: 'RIGHT', session: { name: 'Pull' },
        exerciseLogs: [{ exerciseId: 'row', sets: [{ status: 'done', reps: 10, weightKg: 20 }, { status: 'skipped' }], extraSets: [{ kind: 'warmup', reps: 10, weightKg: 10 }] }] },
      { id: 'w1', sessionId: 's1', startedAt: new Date(now - 90 * day), completedAt: new Date(now - 90 * day + 60_000), feeling: null, session: { name: 'Pull' },
        exerciseLogs: [{ exerciseId: 'row', sets: [{ status: 'done', reps: 5, weightKg: 10 }] }] },
    ] as never)

    const r = await progressSummary('auth', 56)
    expect(r.totals).toEqual({ workouts: 2, sets: 2, volumeKg: 250 })
    expect(r.workouts).toEqual([
      expect.objectContaining({ id: 'w2', sessionName: 'Pull', sets: 1, volumeKg: 200, minutes: 50, feeling: 'RIGHT' }),
    ])
  })
})

describe('workoutDetail', () => {
  it("names each exercise and refuses someone else's workout", async () => {
    vi.mocked(prisma.workoutLog.findFirst).mockResolvedValueOnce({
      id: 'w2', startedAt: new Date('2026-11-24T10:00:00Z'), completedAt: new Date('2026-11-24T11:00:00Z'), feeling: null, session: { name: 'Pull' },
      exerciseLogs: [{ exerciseId: 'row', sets: [{ status: 'done', reps: 10, weightKg: 20, rir: 2 }], extraSets: [{ kind: 'drop', reps: 8, weightKg: 15 }] }],
    } as never)
    vi.mocked(prisma.exercise.findMany).mockResolvedValue([{ id: 'row', name: 'Dumbbell Row' }] as never)
    await expect(workoutDetail('auth', 'w2')).resolves.toMatchObject({
      minutes: 60,
      exercises: [{ name: 'Dumbbell Row', sets: [{ reps: 10, weightKg: 20, rir: 2 }], extraSets: [{ kind: 'drop', reps: 8, weightKg: 15 }] }],
    })
    expect(vi.mocked(prisma.workoutLog.findFirst).mock.calls[0][0]).toMatchObject({ where: { id: 'w2', userId: 'u1' } })

    vi.mocked(prisma.workoutLog.findFirst).mockResolvedValueOnce(null)
    await expect(workoutDetail('auth', 'theirs')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
