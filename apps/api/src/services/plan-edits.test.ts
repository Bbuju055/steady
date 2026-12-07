import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { applyPlanEdits, type EditablePlan, type PlanEdit } from './plan-edits'
import { planEditRequest } from './plan-edits.schema'

const row = (id: string, order: number, exerciseId = `ex_${id}`) => ({
  id,
  exerciseId,
  order,
  sets: 3,
  repsMin: 8,
  repsMax: 12,
  restSeconds: 90,
  notes: null,
  customName: null,
  perSide: false,
  amrap: false,
})

const plan = (): EditablePlan => ({
  name: 'V2 Program',
  goal: null,
  scheduleMode: 'FIXED',
  weekStartsOn: 0,
  sessions: [
    { id: 'd1', name: 'Day 1', dayIndex: 0, weekday: 0, kind: 'TRAINING', exercises: [row('a', 0), row('b', 1), row('c', 2)] },
    { id: 'd2', name: 'Day 2', dayIndex: 1, weekday: 2, kind: 'TRAINING', exercises: [row('d', 0)] },
    { id: 'r1', name: 'Rest', dayIndex: 2, weekday: 6, kind: 'REST', exercises: [] },
  ],
})

let n = 0
const ctx = {
  makeId: () => `new_${++n}`,
  exerciseFields: (id: string) => (id.startsWith('ex_') ? {} : null),
}
const run = (edits: PlanEdit[], p = plan()) => applyPlanEdits(p, edits, ctx)
const ok = (edits: PlanEdit[], p = plan()) => {
  const r = run(edits, p)
  if (!r.ok) throw new Error(r.error)
  return r.plan
}

describe('applyPlanEdits', () => {
  it('renames the plan, a day and an exercise, trimming spaces', () => {
    const p = ok([
      { type: 'plan.update', name: '  Saturday   Strength ' },
      { type: 'session.update', sessionId: 'd1', name: 'Push' },
      { type: 'exercise.update', sessionExerciseId: 'a', customName: 'DB Row' },
    ])
    expect(p.name).toBe('Saturday Strength')
    expect(p.sessions[0].name).toBe('Push')
    expect(p.sessions[0].exercises[0].customName).toBe('DB Row')
  })

  it('clears a custom exercise name back to the library name', () => {
    const p = ok([
      { type: 'exercise.update', sessionExerciseId: 'a', customName: 'Mine' },
      { type: 'exercise.update', sessionExerciseId: 'a', customName: '' },
    ])
    expect(p.sessions[0].exercises[0].customName).toBeNull()
  })

  it('rejects an empty plan name and leaves the plan untouched', () => {
    const before = plan()
    const r = run([{ type: 'plan.update', name: 'Fine' }, { type: 'plan.update', name: '   ' }], before)
    expect(r.ok).toBe(false)
    expect(before.name).toBe('V2 Program')
  })

  it('sets a Saturday-start week and moves training onto the chosen days', () => {
    const p = ok([{ type: 'schedule.set', mode: 'FIXED', weekStartsOn: 5, trainingDays: [1, 5] }])
    expect(p.weekStartsOn).toBe(5)
    expect(p.sessions.map((s) => [s.id, s.weekday])).toEqual([['d1', 5], ['d2', 1], ['r1', 6]])
  })

  it('switches to rotation and keeps weekdays for switching back', () => {
    const p = ok([{ type: 'schedule.set', mode: 'ROTATION', weekStartsOn: 0 }])
    expect(p.scheduleMode).toBe('ROTATION')
    expect(p.sessions.map((s) => s.weekday)).toEqual([0, 2, 6])
  })

  it('clears one-week moves and skips when the week itself changes, and keeps them when it does not', () => {
    const withWeek = ok([{ type: 'week.arrange', weekOf: '2026-11-30', moves: [{ sessionId: 'd1', weekday: 1 }], skips: [{ sessionId: 'd2' }] }])
    expect(ok([{ type: 'schedule.set', mode: 'FIXED', weekStartsOn: 5 }], withWeek).weekMoves).toEqual([])
    expect(ok([{ type: 'schedule.set', mode: 'FIXED', weekStartsOn: 0, trainingDays: [1, 3] }], withWeek).weekMoves).toEqual([])
    expect(ok([{ type: 'schedule.set', mode: 'ROTATION', weekStartsOn: 0 }], withWeek).weekMoves).toEqual([])

    expect(ok([{ type: 'schedule.set', mode: 'FIXED', weekStartsOn: 0, trainingDays: [0, 2] }], withWeek).weekMoves).toHaveLength(2)
  })

  it('moves a session onto an occupied weekday by swapping', () => {
    const p = ok([{ type: 'session.move', sessionId: 'd1', weekday: 2 }])
    expect(p.sessions.find((s) => s.id === 'd1')?.weekday).toBe(2)
    expect(p.sessions.find((s) => s.id === 'd2')?.weekday).toBe(0)
  })

  it('moves a session for one week only, swapping with that day and keeping the plan', () => {
    const p = ok([{ type: 'session.move', sessionId: 'd1', weekday: 2, weekOf: '2026-11-30' }])
    expect(p.sessions.map((s) => s.weekday)).toEqual([0, 2, 6])
    expect(p.weekMoves).toEqual([
      { weekOf: '2026-11-30', sessionId: 'd1', weekday: 2 },
      { weekOf: '2026-11-30', sessionId: 'd2', weekday: 0 },
    ])

    const back = ok([{ type: 'session.move', sessionId: 'd1', weekday: 0, weekOf: '2026-11-30' }], p)
    expect(back.weekMoves).toEqual([])
    const later = ok([{ type: 'session.move', sessionId: 'd2', weekday: 3, weekOf: '2026-12-07' }], p)
    expect(later.weekMoves).toHaveLength(3)
    const muchLater = ok([{ type: 'session.move', sessionId: 'd2', weekday: 3, weekOf: '2026-12-21' }], p)
    expect(muchLater.weekMoves).toEqual([{ weekOf: '2026-12-21', sessionId: 'd2', weekday: 3 }])
    expect(run([{ type: 'session.move', sessionId: 'd1', weekday: 2, weekOf: 'next week' }]).ok).toBe(false)
  })

  it('sets one week in full: moves, carried-over sessions and skips', () => {
    const p = ok([
      {
        type: 'week.arrange',
        weekOf: '2026-12-07',
        moves: [
          { sessionId: 'd1', weekday: 1 },
          { sessionId: 'd2', weekday: 0, from: '2026-11-30' },
          { sessionId: 'd2', weekday: 3 },
        ],
        skips: [{ sessionId: 'd1', reason: '  Sick  ' }],
      },
    ])
    expect(p.weekMoves).toEqual([
      { weekOf: '2026-12-07', sessionId: 'd1', weekday: 1 },
      { weekOf: '2026-12-07', sessionId: 'd2', weekday: 0, from: '2026-11-30' },
      { weekOf: '2026-12-07', sessionId: 'd2', weekday: 3 },
      { weekOf: '2026-12-07', sessionId: 'd1', skip: true, reason: 'Sick' },
    ])

    const undone = ok([{ type: 'week.arrange', weekOf: '2026-12-07', moves: [], skips: [] }], p)
    expect(undone.weekMoves).toEqual([])

    const other = ok([{ type: 'week.arrange', weekOf: '2026-11-30', moves: [{ sessionId: 'd1', weekday: 0 }], skips: [] }], p)
    expect(other.weekMoves).toHaveLength(4)
    const bad = (moves: unknown[], skips: unknown[] = [], weekOf = '2026-12-07') =>
      run([{ type: 'week.arrange', weekOf, moves, skips } as never]).ok
    expect(bad([{ sessionId: 'nope', weekday: 1 }])).toBe(false)
    expect(bad([{ sessionId: 'd1', weekday: 1, from: '2026-12-07' }])).toBe(false)
    expect(bad([{ sessionId: 'd1', weekday: 1 }, { sessionId: 'd1', weekday: 2 }])).toBe(false)
    expect(bad([], [{ sessionId: 'd1', reason: 'x'.repeat(200) }])).toBe(false)
    expect(bad([], [], '2026-02-31')).toBe(false)
  })

  it('reorders days and renumbers dayIndex', () => {
    const p = ok([{ type: 'session.reorder', orderedIds: ['d2', 'd1', 'r1'] }])
    expect(p.sessions.map((s) => [s.id, s.dayIndex])).toEqual([['d2', 0], ['d1', 1], ['r1', 2]])
    expect(run([{ type: 'session.reorder', orderedIds: ['d2', 'd1'] }]).ok).toBe(false)
  })

  it('updates sets, reps, rest and notes within limits', () => {
    const p = ok([
      { type: 'exercise.update', sessionExerciseId: 'b', sets: 4, repsMin: 6, repsMax: 8, restSeconds: 120, notes: ' slow negatives ' },
    ])
    const b = p.sessions[0].exercises[1]
    expect([b.sets, b.repsMin, b.repsMax, b.restSeconds, b.notes]).toEqual([4, 6, 8, 120, 'slow negatives'])
    expect(run([{ type: 'exercise.update', sessionExerciseId: 'b', repsMin: 12, repsMax: 8 }]).ok).toBe(false)
    expect(run([{ type: 'exercise.update', sessionExerciseId: 'b', sets: 0 }]).ok).toBe(false)
    expect(run([{ type: 'exercise.update', sessionExerciseId: 'b', restSeconds: 901 }]).ok).toBe(false)
  })

  it('plans 0 to 4 warm-up sets, on update and on add', () => {
    const p = ok([
      { type: 'exercise.update', sessionExerciseId: 'b', warmupSets: 2 },
      { type: 'exercise.add', sessionId: 'd1', exerciseId: 'ex_z', sets: 3, repsMin: 5, repsMax: 5, restSeconds: 180, warmupSets: 3, customName: 'Paused Squat' },
    ])
    expect(p.sessions[0].exercises[1].warmupSets).toBe(2)
    const added = p.sessions[0].exercises.at(-1)!
    expect([added.warmupSets, added.customName]).toEqual([3, 'Paused Squat'])
    expect(run([{ type: 'exercise.update', sessionExerciseId: 'b', warmupSets: 5 }]).ok).toBe(false)
    expect(run([{ type: 'exercise.update', sessionExerciseId: 'b', warmupSets: -1 }]).ok).toBe(false)
  })

  it('allows max-reps sets with no upper bound', () => {
    const p = ok([{ type: 'exercise.update', sessionExerciseId: 'b', amrap: true, repsMin: 0, repsMax: 0 }])
    expect(p.sessions[0].exercises[1].amrap).toBe(true)
  })

  it('adds, removes and reorders exercises with clean order numbers', () => {
    const p = ok([
      { type: 'exercise.add', sessionId: 'd1', exerciseId: 'ex_z', sets: 2, repsMin: 10, repsMax: 15, restSeconds: 60 },
      { type: 'exercise.remove', sessionExerciseId: 'b' },
    ])
    const ids = p.sessions[0].exercises.map((e) => e.id)
    expect(ids).toEqual(['a', 'c', expect.stringMatching(/^new_/)])
    const p2 = ok([{ type: 'exercise.reorder', sessionId: 'd1', orderedIds: [ids[2], 'a', 'c'] }], p)
    expect(p2.sessions[0].exercises.map((e) => [e.id, e.order])).toEqual([[ids[2], 0], ['a', 1], ['c', 2]])
  })

  it('groups exercises into supersets and takes them apart again', () => {
    const p = ok([{ type: 'exercise.superset', sessionId: 'd1', sessionExerciseIds: ['a', 'b'] }])
    expect(p.sessions[0].exercises.map((e) => e.supersetGroup ?? null)).toEqual(['S1', 'S1', null])
    const p2 = ok([{ type: 'exercise.superset', sessionId: 'd1', sessionExerciseIds: ['b', 'c'] }], p)

    expect(p2.sessions[0].exercises.map((e) => e.supersetGroup ?? null)).toEqual([null, 'S2', 'S2'])
    const p3 = ok([{ type: 'exercise.unsuperset', sessionExerciseId: 'c' }], p2)
    expect(p3.sessions[0].exercises.every((e) => !e.supersetGroup)).toBe(true)
    expect(run([{ type: 'exercise.superset', sessionId: 'd1', sessionExerciseIds: ['a'] }]).ok).toBe(false)
    expect(run([{ type: 'exercise.superset', sessionId: 'd1', sessionExerciseIds: ['a', 'd'] }]).ok).toBe(false)
  })

  it('refuses an exercise that is not in the library', () => {
    expect(run([{ type: 'exercise.add', sessionId: 'd1', exerciseId: 'nope', sets: 3, repsMin: 8, repsMax: 10, restSeconds: 60 }]).ok).toBe(false)
    expect(run([{ type: 'exercise.swap', sessionExerciseId: 'a', exerciseId: 'nope' }]).ok).toBe(false)
  })

  it('swaps the exercise and drops the old custom name', () => {
    const p = ok([
      { type: 'exercise.update', sessionExerciseId: 'a', customName: 'Old' },
      { type: 'exercise.swap', sessionExerciseId: 'a', exerciseId: 'ex_new' },
    ])
    expect(p.sessions[0].exercises[0]).toMatchObject({ exerciseId: 'ex_new', customName: null, sets: 3 })
  })

  it('reports an id that is gone', () => {
    const r = run([{ type: 'exercise.remove', sessionExerciseId: 'zzz' }])
    expect(r).toEqual({ ok: false, error: 'That exercise is no longer in the plan.' })
  })
})

describe('planEditRequest', () => {
  it('accepts a valid batch and rejects unknown fields or types', () => {
    const base = { baseVersion: 3, idempotencyKey: 'm-abcdefgh' }
    expect(planEditRequest.safeParse({ ...base, edits: [{ type: 'plan.update', name: 'X' }] }).success).toBe(true)
    expect(planEditRequest.safeParse({ ...base, edits: [{ type: 'plan.update', name: 'X', userId: 'u' }] }).success).toBe(false)
    expect(planEditRequest.safeParse({ ...base, edits: [{ type: 'plan.delete' }] }).success).toBe(false)
    expect(planEditRequest.safeParse({ ...base, edits: [] }).success).toBe(false)
  })
})

describe('mobile copy', () => {
  it('apps/mobile/lib/plan-edits.ts is identical to this file', () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    expect(read('../../../mobile/lib/plan-edits.ts')).toBe(read('./plan-edits.ts'))
  })
})
