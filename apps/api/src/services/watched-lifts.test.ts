import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    exercise: { findMany: vi.fn() },
  },
}))

import { prisma } from '../db/client'
import { setWatchedLifts, watchedLiftsInput } from './watched-lifts'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
  vi.mocked(prisma.user.update).mockImplementation((async ({ data }: { data: { watchedLifts: string[] } }) => ({ watchedLifts: data.watchedLifts })) as never)
  vi.mocked(prisma.exercise.findMany).mockImplementation((async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id !== 'missing').map((id) => ({ id, name: id.toUpperCase() }))) as never)
})

describe('watched lifts', () => {
  it('saves up to three, in order, without duplicates', async () => {
    await expect(setWatchedLifts('auth', ['bench', 'squat', 'bench'])).resolves.toEqual({
      watchedLifts: ['bench', 'squat'],
      watched: [{ exerciseId: 'bench', name: 'BENCH' }, { exerciseId: 'squat', name: 'SQUAT' }],
    })
    const where = vi.mocked(prisma.exercise.findMany).mock.calls[0][0]!.where
    expect(where).toMatchObject({ OR: [{ createdByUserId: null }, { createdByUserId: 'u1' }] })
  })

  it('clears the list', async () => {
    await expect(setWatchedLifts('auth', [])).resolves.toEqual({ watchedLifts: [], watched: [] })
    expect(prisma.exercise.findMany).not.toHaveBeenCalled()
  })

  it('refuses a fourth lift, an unknown exercise and a missing sign-in', async () => {
    await expect(setWatchedLifts('auth', ['a', 'b', 'c', 'd'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(setWatchedLifts('auth', ['a', 'missing'])).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setWatchedLifts(null, ['a'])).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('validates the body', () => {
    expect(watchedLiftsInput.safeParse({ exerciseIds: ['a'] }).success).toBe(true)
    expect(watchedLiftsInput.safeParse({ exerciseIds: 'a' }).success).toBe(false)
    expect(watchedLiftsInput.safeParse({ exerciseIds: [], extra: 1 }).success).toBe(false)
  })
})
