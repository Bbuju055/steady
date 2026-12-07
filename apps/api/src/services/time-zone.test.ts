import { describe, expect, test, vi } from 'vitest'

vi.mock('../db/client', () => ({ prisma: {} }))

import { readTimeZone, wallClock } from './time-zone'
import { nextSessionFor } from './tool-core'

const plan = {
  sessions: [
    { id: 'wed', dayIndex: 0, kind: 'TRAINING', weekday: 2 },
    { id: 'thu', dayIndex: 1, kind: 'TRAINING', weekday: 3 },
  ],
}

const evening = new Date('2026-11-26T01:03:00Z')

describe("the person's own day", () => {
  test('Wednesday evening in New York is still Wednesday', () => {
    expect(nextSessionFor(plan, [], 'America/New_York', evening)?.id).toBe('wed')
  })

  test('the same instant is Thursday in Tokyo', () => {
    expect(nextSessionFor(plan, [], 'Asia/Tokyo', evening)?.id).toBe('thu')
  })

  test("a session finished earlier that evening counts as today's", () => {
    const done = [{ sessionId: 'wed', completedAt: new Date('2026-11-26T00:30:00Z') }]
    expect(nextSessionFor(plan, done, 'America/New_York', evening)?.id).toBe('thu')
  })

  test('wall clock reads the zone, not the server', () => {
    const d = wallClock(evening, 'America/New_York')
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([25, 20, 3])
  })

  test('only real zones are accepted', () => {
    expect(readTimeZone('America/New_York')).toBe('America/New_York')
    expect(readTimeZone('Mars/Olympus')).toBeNull()
    expect(readTimeZone('')).toBeNull()
    expect(readTimeZone(undefined)).toBeNull()
  })
})
