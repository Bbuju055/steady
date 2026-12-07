import { describe, expect, it } from 'vitest'
import { msUntilNextRun } from './hourly'

describe('msUntilNextRun', () => {
  it('waits for five past the current hour when it has not come yet', () => {
    expect(msUntilNextRun(new Date('2026-11-29T13:02:00Z'))).toBe(3 * 60_000)
  })
  it('rolls to the next hour once five past has gone', () => {
    expect(msUntilNextRun(new Date('2026-11-29T13:05:00Z'))).toBe(60 * 60_000)
    expect(msUntilNextRun(new Date('2026-11-29T23:30:00Z'))).toBe(35 * 60_000)
  })
})
