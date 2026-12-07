import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { estimate1RM, increment, stalled, suggestNext, workingWeight, type Prescription } from './progression'

const row: Prescription = { sets: 3, repsMin: 10, repsMax: 12, amrap: false, movementPattern: 'pull_h' }
const curl: Prescription = { ...row, movementPattern: 'arms' }
const sets = (weight: number, ...reps: number[]) => reps.map((r) => ({ weight, reps: r }))

describe('suggestNext', () => {
  it('moves up one increment when every set hit the top of the range', () => {
    expect(suggestNext(row, sets(50, 12, 12, 12), 'LBS')).toEqual({ kind: 'increase', from: 50, weight: 55, reason: 'You hit 12/12/12 at 50 lb.' })
    expect(suggestNext(curl, sets(20, 12, 13, 12), 'LBS')?.weight).toBe(22.5)
    expect(suggestNext(row, sets(22.5, 12, 12, 12), 'KG')?.weight).toBe(25)
    expect(suggestNext(curl, sets(10, 12, 12, 12), 'KG')?.weight).toBe(11)
  })

  it("uses the plan's own increments in pounds", () => {
    expect(suggestNext(row, sets(50, 12, 12, 12), 'LBS', { incrementLbCompound: 10 })?.weight).toBe(60)
    expect(increment('arms', 'LBS', { incrementLbIsolation: 5 })).toBe(5)
    expect(increment('arms', 'LBS', { incrementLbIsolation: -1 })).toBe(2.5)
  })

  it('holds the weight when a set fell short or sets are missing', () => {
    expect(suggestNext(row, sets(50, 12, 11, 10), 'LBS')).toEqual({
      kind: 'hold',
      from: 50,
      weight: 50,
      reason: 'Stay at 50 lb until you get 12 on all 3 sets. Today: 12/11/10.',
    })
    expect(suggestNext(row, sets(50, 12, 12), 'LBS')?.kind).toBe('hold')
  })

  it('judges mixed weights by the lightest set', () => {
    expect(suggestNext(row, [{ weight: 55, reps: 12 }, { weight: 50, reps: 12 }, { weight: 50, reps: 12 }], 'LBS')).toMatchObject({ from: 50, weight: 55 })
  })

  it('suggests nothing for max-rep sets, bodyweight work or an empty log', () => {
    expect(suggestNext({ ...row, amrap: true }, sets(50, 20, 18), 'LBS')).toBeNull()
    expect(suggestNext(row, sets(0, 12, 12, 12), 'LBS')).toBeNull()
    expect(suggestNext(row, [{ weight: 50, reps: 12 }, { weight: 0, reps: 12 }], 'LBS')).toBeNull()
    expect(suggestNext(row, [], 'LBS')).toBeNull()
  })
})

describe('stalled', () => {
  const now = new Date('2026-11-25T12:00:00Z')
  const at = (daysAgo: number, weight: number) => ({ date: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), weight })

  it('flags three or more sessions at one weight spanning the stall weeks', () => {
    expect(stalled([at(30, 130), at(21, 135), at(14, 135), at(7, 135), at(0, 135)], 3, now)).toEqual({ weeks: 3, weight: 135 })
  })

  it('stays quiet while the lift is still moving, too recent, or too few sessions', () => {
    expect(stalled([at(21, 125), at(14, 130), at(7, 135), at(0, 135)], 3, now)).toBeNull()
    expect(stalled([at(13, 135), at(7, 135), at(0, 135)], 3, now)).toBeNull()
    expect(stalled([at(28, 135), at(0, 135)], 3, now)).toBeNull()
    expect(stalled([at(28, 0), at(14, 0), at(0, 0)], 3, now)).toBeNull()
    expect(stalled([], 3, now)).toBeNull()
  })
})

describe('workingWeight and estimate1RM', () => {
  it('reads the lightest loaded set and estimates a one-rep max from 1 to 12 reps', () => {
    expect(workingWeight([{ weight: 55, reps: 8 }, { weight: 50, reps: 10 }])).toBe(50)
    expect(workingWeight([{ weight: 0, reps: 10 }])).toBe(0)
    expect(estimate1RM(100, 10)).toBe(133.3)
    expect(estimate1RM(100, 1)).toBe(100)
    expect(estimate1RM(100, 15)).toBeNull()
    expect(estimate1RM(0, 5)).toBeNull()
  })
})

describe('mobile copy', () => {
  it('apps/mobile/lib/progression.ts is identical to this file', () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    expect(read('../../../mobile/lib/progression.ts')).toBe(read('./progression.ts'))
  })
})
