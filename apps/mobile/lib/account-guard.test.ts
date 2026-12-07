import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => new Map<string, string>())
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => void store.set(k, v),
    removeItem: async (k: string) => void store.delete(k),
  },
}))
vi.mock('./api', () => ({ deviceTimeZone: () => 'UTC', newIdempotencyKey: () => `k-${Math.random()}`, api: {}, openWorkoutOf: () => null }))
vi.mock('./health', () => ({ useHealth: { getState: () => ({ setConnected: () => undefined }) } }))
vi.mock('./calendar', () => ({ useCalendarAccess: { getState: () => ({ setConnected: () => undefined }) } }))
vi.mock('./offline-cache', () => ({ clearOfflineCache: async () => undefined }))
vi.mock('./keep-safe', () => ({ keepSafeFor: () => undefined, recoverFor: async () => 0 }))

import { claimPhone, onAccountChange, parkForSignOut } from './account-guard'
import { useWorkout } from './workout-store'

const unsent = { key: 'k1', kind: 'log' as const, workoutId: 'w-a', exerciseId: 'e1', setNumber: 1, weight: 50, reps: 10, status: 'done' as const, unit: 'LBS' as const }

beforeEach(() => {
  store.clear()
  useWorkout.getState().finish()
  useWorkout.setState({ pending: [], lastWeight: {} })
})

describe('claimPhone', () => {
  it("parks one account's open workout and unsent sets when another signs in, and gives them back", async () => {
    await claimPhone('a')
    useWorkout.setState({ workoutId: 'w-a', sessionId: 's1', pending: [unsent], lastWeight: { e1: 50 } })
    const cleared = vi.fn()
    onAccountChange(cleared)

    await claimPhone('b')

    expect(useWorkout.getState().workoutId).toBeNull()
    expect(useWorkout.getState().pending).toEqual([])
    expect(useWorkout.getState().lastWeight).toEqual({})
    expect(cleared).toHaveBeenCalledOnce()

    await claimPhone('a')
    expect(useWorkout.getState().workoutId).toBe('w-a')
    expect(useWorkout.getState().pending).toEqual([unsent])
    expect(useWorkout.getState().lastWeight).toEqual({ e1: 50 })
  })

  it('changes nothing when the same account signs in again', async () => {
    await claimPhone('a')
    useWorkout.setState({ workoutId: 'w-a', pending: [unsent] })
    await claimPhone('a')
    expect(useWorkout.getState().workoutId).toBe('w-a')
    expect(useWorkout.getState().pending).toHaveLength(1)
  })

  it("never overwrites a workout already on the phone with a parked one", async () => {
    await claimPhone('a')
    useWorkout.setState({ workoutId: 'w-a', pending: [unsent] })
    await claimPhone('b')
    useWorkout.setState({ workoutId: 'w-b' })

    await claimPhone('a')
    expect(useWorkout.getState().workoutId).toBe('w-a')
    await claimPhone('b')
    expect(useWorkout.getState().workoutId).toBe('w-b')
  })

  it('takes over quietly on a phone that never recorded an owner (an update from before this)', async () => {
    useWorkout.setState({ workoutId: 'w-old', pending: [unsent] })
    await claimPhone('a')
    expect(useWorkout.getState().workoutId).toBe('w-old')
  })

  it('keeps unsent sets through an in-app sign-out and sends them after signing back in', async () => {
    await claimPhone('a')
    useWorkout.setState({ workoutId: 'w-a', pending: [unsent] })
    await parkForSignOut('a')
    expect(useWorkout.getState().pending).toEqual([])
    await claimPhone('a')
    expect(useWorkout.getState().pending).toEqual([unsent])
  })
})
