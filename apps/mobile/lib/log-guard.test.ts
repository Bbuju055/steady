import { describe, expect, it } from 'vitest'
import { nextRow, settled, SETTLE_MS, track } from './log-guard'

describe('Log button settle time', () => {
  it('ignores a second tap that lands just after the button changed', () => {
    let t = track(null, 'row:0:0:false', 0)
    expect(settled(t, 1_000)).toBe(true)

    t = track(t, 'row:1:0:true', 1_000)
    expect(settled(t, 1_120)).toBe(false)
    expect(settled(t, 1_000 + SETTLE_MS)).toBe(true)
  })

  it('keeps the time while the button logs the same thing', () => {
    const a = track(null, 'k', 10)
    expect(track(a, 'k', 900)).toBe(a)
  })

  it('lets deliberate quick logging through (a third of a second a tap)', () => {
    let t = track(null, 'a', 0)
    let now = 0
    for (let set = 1; set <= 4; set++) {
      now += 333
      expect(settled(t, now)).toBe(true)
      t = track(t, `a:${set}`, now)
    }
  })
})

describe('next row after a set', () => {
  const items = [
    { id: 'a', sets: 3 },
    { id: 'b', sets: 2 },
    { id: 'c', sets: 2 },
  ]
  it('stays while the row has sets left', () => {
    expect(nextRow(items, 0, { a: [1, 2] })).toBeNull()
  })
  it('moves to the next unfinished row, wrapping around', () => {
    expect(nextRow(items, 0, { a: [1, 2, 3] })).toBe(1)
    expect(nextRow(items, 0, { a: [1, 2, 3], b: [1, 2] })).toBe(2)
    expect(nextRow(items, 2, { c: [1, 2] })).toBe(0)
  })
  it('is null when everything is done', () => {
    expect(nextRow(items, 1, { a: [1, 2, 3], b: [1, 2], c: [1, 2] })).toBeNull()
  })
})
