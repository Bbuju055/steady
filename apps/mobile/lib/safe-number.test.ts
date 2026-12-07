import { describe, expect, it } from 'vitest'
import { cleanSaved, safeNumber } from './safe-number'

describe('safeNumber', () => {
  it('keeps numbers and turns anything else into 0', () => {
    expect(safeNumber(42.5)).toBe(42.5)
    expect(safeNumber({ nativeEvent: {} })).toBe(0)
    expect(safeNumber(undefined)).toBe(0)
    expect(safeNumber(NaN)).toBe(0)
  })
})

describe('cleanSaved', () => {
  it('drops a set saved with a press event as its weight', () => {
    const saved = {
      sets: { bench: [{ weight: 135, reps: 8 }, { weight: { nativeEvent: {} }, reps: 8 }] },
      extras: {},
      pending: [
        { weight: 135, reps: 8 },
        { weight: { nativeEvent: {} }, reps: 8 },
        { weight: undefined, reps: 10 },
        { weight: undefined, reps: undefined },
      ],
    }
    const out = cleanSaved(saved)
    expect(out.sets!.bench).toEqual([{ weight: 135, reps: 8 }])
    expect(out.pending).toHaveLength(3)
  })

  it('leaves the store defaults alone on a fresh install with nothing saved', () => {
    const out = cleanSaved({})
    expect('sets' in out).toBe(false)
    expect('extras' in out).toBe(false)
    expect('pending' in out).toBe(false)
    const merged = { sets: {}, extras: {}, pending: [], ...out }
    expect(merged.pending).toEqual([])
    expect(merged.sets).toEqual({})
  })
})
