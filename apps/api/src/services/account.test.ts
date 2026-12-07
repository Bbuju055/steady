import { describe, expect, it, vi } from 'vitest'

const order: string[] = []
const tx = {
  workoutLog: { deleteMany: vi.fn(async () => order.push('workouts')) },
  plan: { deleteMany: vi.fn(async () => order.push('plans')) },
  exercise: { updateMany: vi.fn(async () => order.push('release shared exercises')) },
  user: { delete: vi.fn(async () => order.push('user')) },
  $executeRaw: vi.fn(async (sql: TemplateStringsArray) => order.push(sql.join('?').includes('CoachLine') ? 'coach lines' : 'auth')),
}

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ id: 'u1' })) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  },
}))

import { deleteAccount } from './account'

describe('deleteAccount', () => {
  it('deletes workouts before plans, then the user, the coach lines and the sign-in, then unlinks Apple', async () => {
    const revoke = vi.fn(async () => {
      order.push('apple')
      return 'revoked' as const
    })
    await expect(deleteAccount('00000000-0000-0000-0000-000000000001', { appleAuthorizationCode: 'code', revoke })).resolves.toEqual({
      deleted: true,
      apple: 'revoked',
    })
    expect(order).toEqual(['workouts', 'plans', 'release shared exercises', 'user', 'coach lines', 'auth', 'apple'])
    expect(revoke).toHaveBeenCalledWith('code')
    expect(tx.exercise.updateMany.mock.calls[0]).toBeDefined()
  })

  it('refuses without a signed-in user', async () => {
    await expect(deleteAccount(null)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
