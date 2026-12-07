import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/client', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    pushDevice: { upsert: vi.fn(), deleteMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn() },
    workoutLog: { count: vi.fn() },
  },
}))

import { prisma } from '../db/client'
import { letterPushDue, letterThreshold, pushDeviceInput, registerPushDevice, sendExpoPush, sendLetterPushes } from './push'

const AUTH = '11111111-1111-1111-1111-111111111111'
const TOKEN = 'ExponentPushToken[abcdefghijklmnop]'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1' } as never)
})

describe('push devices', () => {
  it('registers a phone with its time zone, and refuses junk', async () => {
    await registerPushDevice(AUTH, pushDeviceInput.parse({ token: TOKEN, timeZone: 'America/New_York' }))
    expect(vi.mocked(prisma.pushDevice.upsert).mock.calls[0][0]).toMatchObject({
      where: { token: TOKEN },
      create: { userId: 'u1', token: TOKEN, timeZone: 'America/New_York', platform: 'ios' },
    })
    await expect(registerPushDevice(AUTH, pushDeviceInput.parse({ token: TOKEN, timeZone: 'Mars/Base' }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(pushDeviceInput.safeParse({ token: 'not-a-token', timeZone: 'UTC' }).success).toBe(false)
  })
})

describe('the letter push', () => {
  const saturday8am = new Date('2026-11-28T13:00:00Z')

  it('is due at 8 AM local on the first day of the plan week, and only then', () => {
    expect(letterPushDue(saturday8am, 'America/New_York', 5)).toBe(true)
    expect(letterPushDue(new Date('2026-11-28T14:00:00Z'), 'America/New_York', 5)).toBe(false)
    expect(letterPushDue(saturday8am, 'America/New_York', 0)).toBe(false)
    expect(letterPushDue(saturday8am, 'Europe/London', 5)).toBe(false)
    expect(letterThreshold(5)).toBe(2)
    expect(letterThreshold(1)).toBe(1)
  })

  it('sends to due devices with enough sessions last week, and drops tokens Expo no longer knows', async () => {
    const pro = { proSource: 'comp', proExpiresAt: null }
    const plan = { id: 'p1', weekStartsOn: 5, daysPerWeek: 4, scheduleMode: 'FIXED', sessions: [{ kind: 'TRAINING' }, { kind: 'TRAINING' }] }
    vi.mocked(prisma.pushDevice.findMany).mockResolvedValue([
      { token: TOKEN, timeZone: 'America/New_York', user: { id: 'u1', ...pro, plans: [plan] } },
      { token: 'ExponentPushToken[gonegonegonegone]', timeZone: 'America/New_York', user: { id: 'u2', ...pro, plans: [plan] } },
      { token: 'ExponentPushToken[quietquietquiet1]', timeZone: 'America/New_York', user: { id: 'u3', ...pro, plans: [plan] } },
      { token: 'ExponentPushToken[elsewhereelsewh]', timeZone: 'Asia/Tokyo', user: { id: 'u4', ...pro, plans: [plan] } },

      { token: 'ExponentPushToken[freefreefreefree]', timeZone: 'America/New_York', user: { id: 'u5', proSource: null, proExpiresAt: null, plans: [plan] } },
    ] as never)
    vi.mocked(prisma.workoutLog.count).mockImplementation((async ({ where }: { where: { userId: string; completedAt: { gte: Date; lt: Date } } }) => {
      expect(where.completedAt.gte.toISOString()).toBe('2026-11-21T05:00:00.000Z')
      expect(where.completedAt.lt.toISOString()).toBe('2026-11-28T05:00:00.000Z')
      return where.userId === 'u3' ? 1 : 3
    }) as never)
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ status: 'ok', id: 't1' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }] }))) as unknown as typeof fetch

    await expect(sendLetterPushes(saturday8am, fetchImpl)).resolves.toEqual({ checked: 5, sent: 1, failed: 1, removed: 1 })
    const sent = JSON.parse((vi.mocked(fetchImpl).mock.calls[0][1] as RequestInit).body as string)
    expect(sent).toEqual([
      { to: TOKEN, sound: 'default', title: 'Your week', body: 'Your letter for last week is ready.', data: { url: '/letter' } },
      expect.objectContaining({ to: 'ExponentPushToken[gonegonegonegone]' }),
    ])
    expect(vi.mocked(prisma.pushDevice.deleteMany).mock.calls[0][0]).toEqual({ where: { token: { in: ['ExponentPushToken[gonegonegonegone]'] } } })
  })

  it('reports a failed request as failed tickets instead of throwing', async () => {
    const fetchImpl = vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch
    await expect(sendExpoPush([{ to: TOKEN, title: 't', body: 'b' }], fetchImpl)).resolves.toEqual([{ status: 'error', message: 'HTTP 503' }])
  })
})
