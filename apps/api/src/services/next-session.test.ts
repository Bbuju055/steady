import { describe, test, expect, vi } from 'vitest'

vi.mock('../db/client', () => ({ prisma: {} }))

import { getNextSessionFromPlan } from './tool-core'

const plan = {
  sessions: [
    { id: 'push', dayIndex: 0, kind: 'TRAINING', weekday: 0 },
    { id: 'legs', dayIndex: 1, kind: 'TRAINING', weekday: 1 },
    { id: 'rest', dayIndex: 2, kind: 'REST', weekday: 3 },
    { id: 'pull', dayIndex: 3, kind: 'TRAINING', weekday: 4 },
  ],
}

const wednesday = new Date('2026-11-25T12:00:00')

describe('next session', () => {
  test('skips rest days and picks the next scheduled day', () => {
    expect(getNextSessionFromPlan(plan, [], wednesday)?.id).toBe('pull')
  })

  test("prefers today's session", () => {
    expect(getNextSessionFromPlan(plan, [], new Date('2026-11-24T08:00:00'))?.id).toBe('legs')
  })

  test('falls back to a missed session once the week is past', () => {
    const done = [{ sessionId: 'pull', completedAt: new Date('2026-11-27T09:00:00') }]
    expect(getNextSessionFromPlan(plan, done, new Date('2026-11-28T09:00:00'))?.id).toBe('push')
  })

  test('works for plans without weekdays', () => {
    const legacy = { sessions: [{ id: 'a', dayIndex: 0 }, { id: 'b', dayIndex: 1 }] }
    expect(getNextSessionFromPlan(legacy, [{ sessionId: 'a', completedAt: wednesday }], wednesday)?.id).toBe('b')
  })
})
