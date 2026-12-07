import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import { saveFinishedWorkout } from './finish-workout'
import { useWorkout, type FinishRequest } from './workout-store'

const h = vi.hoisted(() => ({ offline: false }))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}))
vi.mock('./health', () => ({ saveWorkoutToHealth: vi.fn(async () => undefined) }))
vi.mock('./api', () => {
  const offline = () => Promise.reject(Object.assign(new Error('Network request failed'), { status: 0 }))
  return {
    newIdempotencyKey: () => `k-${Math.random().toString(36).slice(2)}`,
    openWorkoutOf: () => null,
    api: {
      logSet: vi.fn(() => (h.offline ? offline() : Promise.resolve({ success: true }))),
      setTargets: vi.fn(() => (h.offline ? offline() : Promise.resolve({}))),
      workoutDetail: vi.fn((id: string) => (h.offline ? offline() : Promise.resolve({ id, exercises: [] }))),
      completeWorkout: vi.fn(() => (h.offline ? offline() : Promise.resolve({}))),
      startWorkout: vi.fn(() => Promise.resolve({ workoutId: 'w-new' })),
    },
  }
})

const req: FinishRequest = { sessionId: 's1', planId: 'p1', feeling: 'RIGHT', targets: [], unit: 'KG', endedAt: '2026-12-03T19:05:00.000Z' }

beforeEach(() => {
  h.offline = false
  vi.mocked(api.completeWorkout).mockClear()
  useWorkout.getState().finish()
  useWorkout.setState({ pending: [], workoutId: 'w1', sessionId: 's1', startedAt: '2026-12-03T18:00:00.000Z' })
})

describe('saveFinishedWorkout', () => {
  it('keeps everything on the phone and says it can wait when there is no signal', async () => {
    h.offline = true
    useWorkout.getState().setFinishLater(req)
    const result = await saveFinishedWorkout(req)
    expect(result).toMatchObject({ ok: false, offline: true })
    expect(useWorkout.getState().workoutId).toBe('w1')
    expect(useWorkout.getState().finishLater).toEqual(req)
  })

  it('saves later with the time the workout really ended, then clears the phone', async () => {
    useWorkout.getState().setFinishLater(req)
    const result = await saveFinishedWorkout(req)
    expect(result).toEqual({ ok: true })
    expect(api.completeWorkout).toHaveBeenCalledWith('w1', 'RIGHT', expect.any(String), '2026-12-03T19:05:00.000Z')
    expect(useWorkout.getState().workoutId).toBeNull()
    expect(useWorkout.getState().finishLater).toBeNull()
  })
})
