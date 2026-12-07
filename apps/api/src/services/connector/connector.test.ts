import { describe, expect, test, vi } from 'vitest'

vi.mock('../../db/client', () => ({ prisma: {} }))

import { describePlanEditLines } from '../tool-core'
import { newPlan, toParsedProgram } from './proposals'
import { parsedProgramSchema } from '../import/schema'
import { estimatedOneRepMax } from './read'
import { assertCallRate, CONNECTOR_LIMITS, resetCallRate } from './limits'

const plan = {
  id: 'p1',
  name: 'Upper Lower',
  currentVersion: 3,
  sessions: [
    {
      id: 's1',
      name: 'Upper A',
      exercises: [
        { id: 'r1', customName: null, sets: 3, repsMin: 8, repsMax: 10, restSeconds: 90, amrap: false, exercise: { name: 'Bench Press' } },
        { id: 'r2', customName: 'Chest-supported row', sets: 3, repsMin: 10, repsMax: 12, restSeconds: 60, amrap: false, exercise: { name: 'Dumbbell Row' } },
      ],
    },
    { id: 's2', name: 'Lower A', exercises: [] },
  ],
} as never

describe('plan edit lines the person reads in the app', () => {
  test('name what changes, from the plan as it is', () => {
    const lines = describePlanEditLines(
      plan,
      [
        { type: 'session.move', sessionId: 's2', weekday: 4 },
        { type: 'session.move', sessionId: 's1', weekday: 0, weekOf: '2026-11-30' },
        { type: 'exercise.update', sessionExerciseId: 'r1', sets: 4, repsMin: 6, repsMax: 8 },
        { type: 'exercise.swap', sessionExerciseId: 'r2', exerciseId: 'ex_pull_up' },
        { type: 'exercise.add', sessionId: 's2', exerciseId: 'ex_squat', sets: 3, repsMin: 5, repsMax: 5, restSeconds: 180 },
      ],
      new Map([['ex_pull_up', 'Pull-Up'], ['ex_squat', 'Back Squat']])
    )
    expect(lines).toEqual([
      'Move Lower A to Friday',
      'Move Upper A to Monday for the week of 2026-11-30 only',
      'Bench Press in Upper A: 4 × 6–8 (was 3 × 8–10)',
      'Swap Chest-supported row for Pull-Up',
      'Add Back Squat to Lower A: 3 × 5, rest 180s',
    ])
  })
})

describe('a new plan from Claude', () => {
  test('becomes a valid import draft program', () => {
    const input = newPlan.parse({
      name: '4-day upper/lower',
      sessions: [
        { name: 'Upper A', weekday: 0, exercises: [{ name: 'Bench Press', sets: 4, repsMin: 6, repsMax: 8 }, { name: 'Plank', sets: 3, repsMin: 0, amrap: true }] },
        { name: 'Lower A', weekday: 1, exercises: [{ name: 'Split Squat', sets: 3, repsMin: 10, perSide: true }] },
      ],
      progressionRules: ['Add 5 lb when you hit the top of the range on every set'],
    })
    const program = toParsedProgram(input)
    expect(parsedProgramSchema.safeParse(program).success).toBe(true)
    expect(program.sessions[0].exercises[1]).toMatchObject({ amrap: true, repsMin: 0, repsMax: 0 })
    expect(program.sessions[1].exercises[0]).toMatchObject({ repsMin: 10, repsMax: 10, perSide: true, sourceText: 'Split Squat: 3 x 10 / side' })
    expect(program.progression?.rules).toHaveLength(1)
  })

  test('needs at least one session with an exercise', () => {
    expect(newPlan.safeParse({ name: 'Empty', sessions: [] }).success).toBe(false)
    expect(newPlan.safeParse({ name: 'Empty', sessions: [{ name: 'Day', exercises: [] }] }).success).toBe(false)
  })
})

describe('progress maths and limits', () => {
  test('Epley one-rep max, and a single is the lift itself', () => {
    expect(estimatedOneRepMax(100, 1)).toBe(100)
    expect(estimatedOneRepMax(100, 10)).toBeCloseTo(133.3, 1)
  })

  test('the hourly window lets calls through again once it passes', () => {
    resetCallRate()
    const start = 1_000_000_000
    for (let i = 0; i < CONNECTOR_LIMITS.callsPerHour; i++) assertCallRate('a', start + i)
    expect(() => assertCallRate('a', start + 1000)).toThrow(/Too many/)
    expect(() => assertCallRate('b', start + 1000)).not.toThrow()
    expect(() => assertCallRate('a', start + 60 * 60 * 1000 + 500)).not.toThrow()
  })
})
