import { beforeEach, describe, expect, it, vi } from 'vitest'

const keychain = vi.hoisted(() => new Map<string, string>())
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => keychain.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void keychain.set(k, v),
  deleteItemAsync: async (k: string) => void keychain.delete(k),
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}))
vi.mock('./api', () => ({ deviceTimeZone: () => 'UTC', newIdempotencyKey: () => `k-${Math.random()}`, api: {}, openWorkoutOf: () => null }))

import { decode, encode, keepSafeFor, recoverFor, startKeepSafe } from './keep-safe'
import { useWorkout } from './workout-store'

const call = (n: number) => ({ key: `k${n}`, kind: 'log' as const, workoutId: 'w1', exerciseId: 'e1', slot: 'row1', setNumber: n, weight: 60, reps: 8, status: 'done' as const, unit: 'LBS' as const })
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  keychain.clear()
  useWorkout.getState().finish()
  useWorkout.setState({ pending: [] })
})

describe('keep-safe', () => {
  it('splits a long queue into keychain-sized pieces and reads it back', () => {
    const kept = { owner: 'a', calls: Array.from({ length: 40 }, (_, i) => call(i + 1)) }
    const parts = encode(kept)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.length <= 1800)).toBe(true)
    expect(decode(parts)).toEqual(kept)
    expect(decode([...parts.slice(0, -1), null])).toBeNull()
  })

  it('brings unsent sets back after the app storage is wiped (a reinstall), for the same account only', async () => {
    startKeepSafe()
    keepSafeFor('a')
    useWorkout.setState({ pending: [call(1), call(2)] })
    await settle()
    await settle()

    const kept = new Map(keychain)
    useWorkout.setState({ pending: [] })
    await settle()
    await settle()
    keychain.clear()
    for (const [k, v] of kept) keychain.set(k, v)
    expect(await recoverFor('b')).toBe(0)
    expect(await recoverFor('a')).toBe(2)
    expect(useWorkout.getState().pending.map((c) => c.key)).toEqual(['k1', 'k2'])

    expect(await recoverFor('a')).toBe(0)
  })
})
