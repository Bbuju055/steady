import { describe, expect, it, vi } from 'vitest'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}))

import { keepOffline, readSnapshot, snapshotOf } from './offline-cache'

describe('offline cache', () => {
  it('keeps only what Today and a workout need', () => {
    expect(keepOffline(['context'])).toBe(true)
    expect(keepOffline(['me'])).toBe(true)
    expect(keepOffline(['pro'])).toBe(true)
    expect(keepOffline(['session', 's1'])).toBe(true)
    expect(keepOffline(['session', ''])).toBe(false)
    expect(keepOffline(['progress'])).toBe(false)
    expect(keepOffline(['history', 'a,b'])).toBe(false)
  })

  it('round-trips a saved copy and drops anything not kept', () => {
    const now = 1_000_000_000_000
    const saved = snapshotOf([{ key: ['context'], data: { plan: 1 }, updatedAt: now }, { key: ['progress'], data: {}, updatedAt: now }], now)
    expect(readSnapshot(JSON.stringify(saved), now + 1000)).toEqual([{ key: ['context'], data: { plan: 1 }, updatedAt: now }])
  })

  it('ignores a copy that is missing, broken or more than two weeks old', () => {
    const now = 1_000_000_000_000
    expect(readSnapshot(null, now)).toEqual([])
    expect(readSnapshot('{nope', now)).toEqual([])
    const old = snapshotOf([{ key: ['me'], data: {}, updatedAt: now }], now)
    expect(readSnapshot(JSON.stringify(old), now + 15 * 24 * 3_600_000)).toEqual([])
  })
})
