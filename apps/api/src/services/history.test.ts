import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: { user: { findUnique: vi.fn() }, workoutLog: { findMany: vi.fn() } },
}))

import { prisma } from '../db/client'
import { exerciseHistory } from './history'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
})

describe('exerciseHistory', () => {
  it('returns done sets per exercise from completed workouts, oldest first', async () => {
    vi.mocked(prisma.workoutLog.findMany).mockResolvedValue([
      { id: 'w1', startedAt: new Date('2026-11-01T10:00:00Z'), exerciseLogs: [
        { exerciseId: 'row', sets: [{ status: 'done', reps: 12, weightKg: 22.68 }, { status: 'skipped' }, null] },
        { exerciseId: 'other', sets: [{ status: 'done', reps: 5, weightKg: 100 }] },
      ] },
      { id: 'w2', startedAt: new Date('2026-11-08T10:00:00Z'), exerciseLogs: 'corrupt' },
      { id: 'w3', startedAt: new Date('2026-11-15T10:00:00Z'), exerciseLogs: [{ exerciseId: 'row', sets: [{ status: 'adjusted', reps: 10 }] }] },
    ] as never)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await expect(exerciseHistory('auth', ['row', 'squat'])).resolves.toEqual({
      row: [
        { workoutId: 'w1', date: '2026-11-01T10:00:00.000Z', sets: [{ weightKg: 22.68, reps: 12 }] },
        { workoutId: 'w3', date: '2026-11-15T10:00:00.000Z', sets: [{ weightKg: 0, reps: 10 }] },
      ],
      squat: [],
    })
    expect(warn).toHaveBeenCalledOnce()
    expect(vi.mocked(prisma.workoutLog.findMany).mock.calls[0][0]).toMatchObject({ where: { userId: 'u1', completedAt: { not: null } } })
  })

  it('needs a signed-in person', async () => {
    await expect(exerciseHistory(null, ['row'])).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
