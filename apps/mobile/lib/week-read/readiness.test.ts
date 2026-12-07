import { describe, expect, it } from 'vitest'
import { busyByDay } from './lookahead'
import { leans, meanByDay, readiness, readinessCall, readinessFacts, reading, sleepByDay, type DayValue } from './readiness'

const today = '2026-11-25'

function days(n: number, usual: number, now: number | null): DayValue[] {
  const out: DayValue[] = []
  for (let i = n; i >= 1; i--) {
    const d = new Date(Date.UTC(2026, 10, 25 - i)).toISOString().slice(0, 10)
    out.push({ date: d, value: usual + (i % 2 ? 0.1 : -0.1) * usual * 0.05 })
  }
  if (now != null) out.push({ date: today, value: now })
  return out
}

describe('readiness', () => {
  it('needs a week of baseline before it says anything', () => {
    expect(reading(days(6, 7.5, 5), today)).toBeNull()
    expect(reading(days(7, 7.5, 5), today)).toMatchObject({ today: 5 })
    expect(reading(days(20, 7.5, null), today)).toBeNull()
  })

  it('calls a low day only when two numbers agree and none disagrees', () => {
    const low = readiness({ sleepHours: days(20, 7.5, 5.5), hrvMs: days(20, 60, 48), restingBpm: days(20, 55, 56) }, today)
    expect(leans(low)).toEqual({ sleep: 'low', hrv: 'low', resting: 'normal' })
    expect(readinessCall(low)).toBe('low')

    const mixed = readiness({ sleepHours: days(20, 7.5, 5.5), hrvMs: days(20, 60, 70), restingBpm: days(20, 55, 55) }, today)
    expect(readinessCall(mixed)).toBeNull()

    const oneLow = readiness({ sleepHours: days(20, 7.5, 5.5), hrvMs: days(20, 60, 60), restingBpm: days(20, 55, 55) }, today)
    expect(readinessCall(oneLow)).toBeNull()
  })

  it('notices short sleep when sleep is all it knows', () => {
    const r = readiness({ sleepHours: days(20, 7.5, 5), hrvMs: [], restingBpm: [] }, today)
    expect(readinessCall(r)).toBe('short_sleep')
    expect(readinessFacts(r)).toEqual({ sleepHours: 5, usualSleepHours: 7.5 })
  })

  it('stays quiet on a normal day', () => {
    const r = readiness({ sleepHours: days(20, 7.5, 7), hrvMs: days(20, 60, 58), restingBpm: days(20, 55, 56) }, today)
    expect(readinessCall(r)).toBeNull()
  })
})

describe('readiness: day-level numbers from Apple Health', () => {
  const at = (s: string) => new Date(s)
  it('adds up a night once even when the watch and phone both recorded it', () => {
    const nights = sleepByDay([
      { start: at('2026-11-24T23:00:00'), end: at('2026-11-25T06:30:00'), asleep: true },
      { start: at('2026-11-25T01:00:00'), end: at('2026-11-25T07:00:00'), asleep: true },
      { start: at('2026-11-25T07:00:00'), end: at('2026-11-25T07:30:00'), asleep: false },
    ])
    expect(nights).toEqual([{ date: '2026-11-25', value: 8 }])
  })

  it('averages a day of readings and drops bad ones', () => {
    expect(meanByDay([{ date: at('2026-11-25T03:00:00'), value: 40 }, { date: at('2026-11-25T05:00:00'), value: 60 }, { date: at('2026-11-25T06:00:00'), value: 0 }])).toEqual([{ date: '2026-11-25', value: 50 }])
  })
})

describe('calendar look-ahead', () => {
  it('counts booked waking hours once, clipped to the day', () => {
    const day = new Date(2026, 10, 25)
    const spans = [
      { start: new Date(2026, 10, 25, 9), end: new Date(2026, 10, 25, 12) },
      { start: new Date(2026, 10, 25, 11), end: new Date(2026, 10, 25, 13) },
      { start: new Date(2026, 10, 25, 21), end: new Date(2026, 10, 26, 1) },
    ]
    expect(busyByDay(spans, [day])).toEqual({ '2026-11-25': 5 })
  })
})
