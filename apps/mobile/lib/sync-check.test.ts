import { describe, expect, it } from 'vitest'
import { missingFromServer } from './sync-check'

const lb = (n: number) => n / 2.20462

describe('missingFromServer', () => {
  it('finds nothing when the server holds every set', () => {
    const local = { sets: { a: [{ weight: 100, reps: 8, status: 'done' as const }, { weight: 100, reps: 7, status: 'done' as const }] }, extras: {} }
    const server = { exercises: [{ exerciseId: 'a', name: 'A', sets: [{ status: 'done', reps: 8, weightKg: lb(100) }, { status: 'done', reps: 7, weightKg: lb(100) }], extraSets: [] }] }
    expect(missingFromServer(local, server, false)).toEqual([])
  })

  it('resends sets the server dropped, including a gap and a whole exercise', () => {
    const local = {
      sets: { a: [{ weight: 100, reps: 8, status: 'done' as const }, { weight: 100, reps: 8, status: 'done' as const }], b: [{ weight: 20, reps: 12, status: 'done' as const, rir: 2 }] },
      extras: {},
    }
    const server = { exercises: [{ exerciseId: 'a', name: 'A', sets: [null, { status: 'done', reps: 8, weightKg: lb(100) }], extraSets: [] }] }
    expect(missingFromServer(local, server, false)).toEqual([
      { kind: 'log', exerciseId: 'a', setNumber: 1, status: 'done', reps: 8, weight: 100 },
      { kind: 'log', exerciseId: 'b', setNumber: 1, status: 'done', reps: 12, weight: 20, rir: 2 },
    ])
  })

  it('corrects a set the server holds with other numbers', () => {
    const local = { sets: { a: [{ weight: 60, reps: 10, status: 'done' as const }] }, extras: {} }
    const server = { exercises: [{ exerciseId: 'a', name: 'A', sets: [{ status: 'done', reps: 8, weightKg: 60 }], extraSets: [] }] }
    expect(missingFromServer(local, server, true)).toEqual([{ kind: 'correct', exerciseId: 'a', setNumber: 1, status: 'done', reps: 10, weight: 60 }])
  })

  it('resends warm-ups the server is missing', () => {
    const local = { sets: {}, extras: { a: [{ kind: 'warmup' as const, weight: 45, reps: 10 }, { kind: 'warmup' as const, weight: 65, reps: 6 }] } }
    const server = { exercises: [{ exerciseId: 'a', name: 'A', sets: [], extraSets: [{ kind: 'warmup', reps: 10, weightKg: lb(45) }] }] }
    expect(missingFromServer(local, server, false)).toEqual([{ kind: 'extra', exerciseId: 'a', setNumber: 0, status: 'done', reps: 6, weight: 65, extraKind: 'warmup' }])
  })

  it('keeps an exercise listed twice apart by plan row', () => {
    const local = {
      sets: { heavy: [{ weight: 100, reps: 5, status: 'done' as const }], backoff: [{ weight: 70, reps: 10, status: 'done' as const }] },
      extras: {},
      exerciseOf: { heavy: 'bench', backoff: 'bench' },
    }

    const server = { exercises: [{ exerciseId: 'bench', slot: 'heavy', name: 'Bench', sets: [{ status: 'done', reps: 5, weightKg: 100 }], extraSets: [] }] }
    expect(missingFromServer(local, server, true)).toEqual([{ kind: 'log', exerciseId: 'bench', slot: 'backoff', setNumber: 1, status: 'done', reps: 10, weight: 70 }])
  })

  it('matches a row to a log the server wrote before rows existed', () => {
    const local = { sets: { row1: [{ weight: 60, reps: 8, status: 'done' as const }] }, extras: {}, exerciseOf: { row1: 'a' } }
    const server = { exercises: [{ exerciseId: 'a', name: 'A', sets: [{ status: 'done', reps: 8, weightKg: 60 }], extraSets: [] }] }
    expect(missingFromServer(local, server, true)).toEqual([])
  })
})
