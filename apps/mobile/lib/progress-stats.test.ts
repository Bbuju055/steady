import { describe, expect, it } from 'vitest'
import type { WorkoutSummary } from './api'
import type { LiftSession } from './lift-stats'
import { liftChange, newBests, percentChange, weekCounts, weekTotals } from './progress-stats'

const now = new Date('2026-11-25T12:00:00')
const DAY = 86_400_000
const w = (daysAgo: number, sets = 10, volumeKg = 1000): WorkoutSummary => ({
  id: `w${daysAgo}`, sessionId: 's', sessionName: 'Pull', startedAt: new Date(now.getTime() - daysAgo * DAY).toISOString(),
  completedAt: new Date(now.getTime() - daysAgo * DAY + 3_600_000).toISOString(), feeling: null, sets, volumeKg, minutes: 60,
})
const s = (daysAgo: number, weight: number, e1rm: number | null): LiftSession => ({
  workoutId: `x${daysAgo}`, date: new Date(now.getTime() - daysAgo * DAY).toISOString(), weight, sets: [{ weight, reps: 10 }], best: { weight, reps: 10, e1rm },
})

describe('progress stats', () => {
  it('counts sessions per week, this week last', () => {
    const counts = weekCounts([w(1), w(2), w(8)], 0, now, 3)
    expect(counts.map((c) => c.count)).toEqual([0, 1, 2])
  })

  it('counts the same session twice on one day once, but on two days twice', () => {
    const again = { ...w(1), id: 'again', startedAt: new Date(new Date(w(1).startedAt).getTime() + 60_000).toISOString() }
    const other = { ...w(1), id: 'other', sessionId: 'legs' }
    expect(weekTotals([w(1), again, other, w(2)], 0, now).thisWeek.sessions).toBe(3)
    expect(weekCounts([w(1), again], 0, now, 1)[0].count).toBe(1)
  })

  it('totals this week against last week, with percent change', () => {
    const t = weekTotals([w(1, 10, 1200), w(8, 8, 1000)], 0, now)
    expect(t.thisWeek).toEqual({ sessions: 1, sets: 10, volumeKg: 1200 })
    expect(t.lastWeek).toEqual({ sessions: 1, sets: 8, volumeKg: 1000 })
    expect(percentChange(1200, 1000)).toBe(20)
    expect(percentChange(5, 0)).toBeNull()
  })

  it('finds records in the last 30 days, never a first session', () => {
    const bests = newBests(
      [
        { exerciseId: 'row', name: 'Row', sessions: [s(40, 50, 66), s(10, 55, 73)] },
        { exerciseId: 'new', name: 'New lift', sessions: [s(5, 30, 40)] },
        { exerciseId: 'flat', name: 'Flat', sessions: [s(20, 50, 66), s(3, 50, 66)] },
      ],
      now,
    )
    expect(bests).toEqual([{ exerciseId: 'row', name: 'Row', weight: 55, reps: 10, e1rm: 73, date: s(10, 0, 0).date }])
  })

  it('reports working-weight change over 4 weeks', () => {
    expect(liftChange([s(35, 125, null), s(20, 130, null), s(1, 135, null)], now)).toBe(10)
    expect(liftChange([s(10, 125, null), s(1, 135, null)], now)).toBe(10)
    expect(liftChange([s(1, 135, null)], now)).toBeNull()
    expect(liftChange([s(10, 0, null), s(1, 0, null)], now)).toBeNull()
  })
})
