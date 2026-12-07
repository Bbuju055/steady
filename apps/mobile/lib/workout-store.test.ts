import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type Session } from './api'
import { useWorkout } from './workout-store'

const h = vi.hoisted(() => ({ calls: [] as string[], release: null as (() => void) | null, offline: false, refuse: [] as { status: number; code?: string; message: string }[] }))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}))
vi.mock('./api', () => ({
  deviceTimeZone: () => 'Europe/London',
  newIdempotencyKey: () => `k-${Math.random().toString(36).slice(2)}`,
  api: {
    logSet: vi.fn((_w: string, input: { setNumber: number }) => {
      h.calls.push(`log ${input.setNumber}`)
      return input.setNumber === 1 && !h.release ? new Promise<void>((r) => (h.release = r)) : Promise.resolve({ success: true })
    }),
    discardWorkout: vi.fn((w: string) => {
      h.calls.push(`discard ${w}`)
      return Promise.resolve({ success: true })
    }),
    startWorkout: vi.fn((sessionId: string, key: string) => {
      h.calls.push(`start ${sessionId} ${key}`)
      const refusal = h.refuse.shift()
      if (refusal) return Promise.reject(Object.assign(new Error(refusal.message), refusal))
      return h.offline ? Promise.reject(Object.assign(new Error('offline'), { status: 0 })) : Promise.resolve({ workoutId: 'server-w' })
    }),
  },
  openWorkoutOf: () => null,
}))

beforeEach(() => {
  h.calls.length = 0
  h.release = null
  h.offline = false
  h.refuse = []
  useWorkout.getState().finish()
  useWorkout.setState({ pending: [] })
})

describe('workout queue', () => {
  it('keeps a discard queued while a set is still sending', async () => {
    const s = useWorkout.getState()
    s.begin('w1', 's1')
    s.logSet({ exerciseId: 'a', weight: 100, reps: 8, unit: 'LBS', restSeconds: 0 })
    await Promise.resolve()
    useWorkout.getState().discard()
    h.release!()
    await useWorkout.getState().flush()
    expect(h.calls).toEqual(['log 1', 'discard w1'])
    expect(useWorkout.getState().pending).toEqual([])
  })

  it('waits for a flush already running, then sends what was queued meanwhile', async () => {
    const s = useWorkout.getState()
    s.begin('w2', 's1')
    s.logSet({ exerciseId: 'a', weight: 100, reps: 8, unit: 'LBS', restSeconds: 0 })
    s.logSet({ exerciseId: 'a', weight: 100, reps: 8, unit: 'LBS', restSeconds: 0 })
    const waiting = useWorkout.getState().flush()
    h.release!()
    await waiting
    expect(h.calls).toEqual(['log 1', 'log 2'])
    expect(useWorkout.getState().pending).toEqual([])
  })
})

const session = {
  id: 's9',
  exercises: [
    { id: 'row-heavy', exerciseId: 'bench' },
    { id: 'row-backoff', exerciseId: 'bench' },
  ],
} as unknown as Session

describe('rows and offline starts', () => {
  it('keeps an exercise listed twice in two lists and sends each row', async () => {
    h.release = () => undefined
    const s = useWorkout.getState()
    s.begin('w3', session)
    s.logSet({ exerciseId: 'bench', slot: 'row-heavy', weight: 100, reps: 5, unit: 'KG', restSeconds: 0 })
    s.logSet({ exerciseId: 'bench', slot: 'row-backoff', weight: 70, reps: 10, unit: 'KG', restSeconds: 0 })
    await useWorkout.getState().flush()
    expect(useWorkout.getState().sets['row-heavy']).toHaveLength(1)
    expect(useWorkout.getState().sets['row-backoff']).toHaveLength(1)
    const sent = vi.mocked(api.logSet).mock.calls.slice(-2).map((c) => (c[1] as { slot?: string; setNumber: number }))
    expect(sent.map((c) => [c.slot, c.setNumber])).toEqual([['row-heavy', 1], ['row-backoff', 1]])
    expect(useWorkout.getState().lastWeight.bench).toBe(70)
  })

  it('holds sets of a workout started offline, then starts it and sends them under the real id', async () => {
    h.release = () => undefined
    h.offline = true
    const s = useWorkout.getState()
    s.begin('local-start-s9-2026-12-03', session, 'start-s9-2026-12-03')
    s.logSet({ exerciseId: 'bench', slot: 'row-heavy', weight: 100, reps: 5, unit: 'KG', restSeconds: 0 })
    await useWorkout.getState().flush()
    expect(useWorkout.getState().pending).toHaveLength(1)
    expect(useWorkout.getState().workoutId).toBe('local-start-s9-2026-12-03')

    h.offline = false
    await useWorkout.getState().flush()
    expect(h.calls).toContain('start s9 start-s9-2026-12-03')

    expect(vi.mocked(api.startWorkout).mock.calls.at(-1)?.[3]).toBe('Europe/London')
    expect(useWorkout.getState().workoutId).toBe('server-w')
    expect(useWorkout.getState().pending).toEqual([])
    expect(vi.mocked(api.logSet).mock.calls.at(-1)?.[0]).toBe('server-w')
  })

  it('starts under a new key when the day\'s key was already used for another start', async () => {
    h.refuse = [{ status: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'Idempotency key was reused with different input.' }]
    useWorkout.getState().begin('local-start-s9-2026-12-02', session, 'start-s9-2026-12-02')
    expect(await useWorkout.getState().ensureStarted()).toBe(true)
    const starts = h.calls.filter((c) => c.startsWith('start'))
    expect(starts).toHaveLength(2)
    expect(starts[1]).not.toBe(starts[0])
    expect(useWorkout.getState().workoutId).toBe('server-w')
  })

  it('keeps a refusal that waiting won\'t fix, so it is not blamed on the signal', async () => {
    h.refuse = [{ status: 404, code: 'NOT_FOUND', message: 'Session not found.' }]
    useWorkout.getState().begin('local-y', session, 'y')
    expect(await useWorkout.getState().ensureStarted()).toBe(false)
    expect(useWorkout.getState().startFailure).toBe('Session not found.')
    expect(useWorkout.getState().workoutId).toBe('local-y')
    h.offline = true
    expect(await useWorkout.getState().ensureStarted()).toBe(false)
    expect(useWorkout.getState().startFailure).toBeNull()
  })

  it('discarding a workout that never reached the server sends nothing', async () => {
    h.offline = true
    const s = useWorkout.getState()
    s.begin('local-x', session, 'x')
    s.logSet({ exerciseId: 'bench', slot: 'row-heavy', weight: 100, reps: 5, unit: 'KG', restSeconds: 0 })
    await useWorkout.getState().flush()
    h.calls.length = 0
    useWorkout.getState().discard()
    h.offline = false
    await useWorkout.getState().flush()
    expect(h.calls.filter((c) => c.startsWith('discard') || c.startsWith('start'))).toEqual([])
    expect(useWorkout.getState().pending).toEqual([])
  })

  it('moves a workout saved by an older build onto rows, first row of each exercise', () => {
    useWorkout.setState({ workoutId: 'old', sessionId: 's9', keyed: null, session: null, exerciseOf: {}, sets: { bench: [{ weight: 90, reps: 6, status: 'done', at: '' }] }, extras: {} })
    useWorkout.getState().adopt(session)
    const st = useWorkout.getState()
    expect(st.sets).toEqual({ 'row-heavy': [{ weight: 90, reps: 6, status: 'done', at: '' }] })
    expect(st.exerciseOf).toEqual({ 'row-heavy': 'bench', 'row-backoff': 'bench' })
    expect(st.session?.id).toBe('s9')
  })

  it('continues from the sets the server already holds instead of starting at set 1', () => {
    useWorkout.getState().begin('w-srv', session)
    useWorkout.getState().seed(
      { id: 'w-srv', exercises: [{ exerciseId: 'bench', slot: 'row-heavy', name: 'Bench', sets: [{ status: 'done', reps: 5, weightKg: 100 }, null], extraSets: [{ kind: 'warmup', reps: 10, weightKg: 40 }] }] },
      'KG',
    )
    const st = useWorkout.getState()
    expect(st.sets['row-heavy'].map((x) => [x.weight, x.reps, x.status])).toEqual([[100, 5, 'done'], [0, 0, 'skipped']])
    expect(st.extras['row-heavy']).toHaveLength(1)

    useWorkout.getState().seed({ id: 'w-srv', exercises: [] }, 'KG')
    expect(useWorkout.getState().sets['row-heavy']).toHaveLength(2)
  })
})
