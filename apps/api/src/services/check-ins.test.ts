import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    checkIn: { findMany: vi.fn(), create: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
  },
}))

import { prisma } from '../db/client'
import { checkInInput, createCheckIn, deleteCheckIn } from './check-ins'

const AUTH = '11111111-1111-1111-1111-111111111111'
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
  vi.mocked(prisma.checkIn.create).mockImplementation((async ({ data }: { data: unknown }) => data) as never)
})

describe('check-ins', () => {
  it('saves weight, note and photos from the person’s own folder', async () => {
    const input = checkInInput.parse({ date: '2026-11-25', bodyWeightKg: 82.5, note: '  felt strong ', photoPaths: [`${AUTH}/c1/front.jpg`] })
    await createCheckIn(AUTH, input)
    expect(vi.mocked(prisma.checkIn.create).mock.calls[0][0]).toMatchObject({
      data: { userId: 'u1', bodyWeightKg: 82.5, note: 'felt strong', photoPaths: [`${AUTH}/c1/front.jpg`], date: new Date('2026-11-25T00:00:00.000Z') },
    })
  })

  it('refuses photos outside the folder, empty check-ins and bad input', async () => {
    await expect(createCheckIn(AUTH, checkInInput.parse({ date: '2026-11-25', photoPaths: ['someone-else/x.jpg'] }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(createCheckIn(AUTH, checkInInput.parse({ date: '2026-11-25', photoPaths: [`${AUTH}/../x.jpg`] }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(createCheckIn(AUTH, checkInInput.parse({ date: '2026-11-25', note: '   ' }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(checkInInput.safeParse({ date: '25/11/2026' }).success).toBe(false)
    expect(checkInInput.safeParse({ date: '2026-11-25', photoPaths: ['a', 'b', 'c', 'd'] }).success).toBe(false)
    expect(checkInInput.safeParse({ date: '2026-11-25', bodyWeightKg: 5 }).success).toBe(false)
  })

  it('deletes only your own check-in and hands back its photos', async () => {
    vi.mocked(prisma.checkIn.findFirst).mockResolvedValueOnce({ id: 'c1', photoPaths: ['p'] } as never)
    await expect(deleteCheckIn(AUTH, 'c1')).resolves.toEqual({ deleted: true, photoPaths: ['p'] })
    vi.mocked(prisma.checkIn.findFirst).mockResolvedValueOnce(null)
    await expect(deleteCheckIn(AUTH, 'theirs')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
