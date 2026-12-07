import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { extractPlanText, normalizeText } from './extract'
import { parsePlanTextWithRules, parsePrescription, parseRestSeconds, splitExerciseName } from './parse-rules'
import { matchProgram, normalizeName, type MatchableExercise } from './match'
import { blockingIssues, collectWarnings, summarize } from './review'
import { buildEdgeSchema } from './edge-schema'
import { EXERCISE_LIBRARY } from '../library/exercises'

const fixture = resolve(__dirname, '__fixtures__/five-day-program-v2.docx')
const library: MatchableExercise[] = EXERCISE_LIBRARY.map((e) => ({
  id: `ex_${e.slug.replace(/-/g, '_')}`,
  slug: e.slug,
  name: e.name,
  aliases: e.aliases,
  equipment: e.equipment,
}))

async function loadV2() {
  const text = await extractPlanText({
    buffer: readFileSync(fixture),
    fileName: 'five-day-program-v2.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
  return { text, program: parsePlanTextWithRules(text) }
}

describe('v2 program golden import (rules parser)', () => {
  test('finds every training day on the right weekday', async () => {
    const { program } = await loadV2()
    expect(program.sessions).toHaveLength(5)
    expect(program.name).toBe('5-Day Training Program')
    expect(program.goal).toMatch(/^Recomposition/)
    expect(program.sessions.map((s) => s.weekday)).toEqual([0, 1, 2, 4, 5])
    expect(program.restWeekdays).toEqual([3, 6])
    expect(program.sessions.map((s) => s.exercises.length)).toEqual([7, 9, 7, 9, 9])
  })

  test('keeps prescriptions, per-side and AMRAP flags', async () => {
    const { program } = await loadV2()
    const [push, , pull] = program.sessions
    expect(push.exercises[0]).toMatchObject({ name: 'Incline Dumbbell Press', sets: 4, repsMin: 6, repsMax: 10, restSeconds: 90 })
    expect(push.exercises.find((e) => e.name.startsWith('Half-Kneeling'))?.perSide).toBe(true)
    expect(pull.exercises[0]).toMatchObject({ sets: 3, amrap: true })
  })

  test('captures alternatives, equipment options, supersets and swaps', async () => {
    const { program } = await loadV2()
    const day5 = program.sessions[4]
    expect(day5.exercises[0].alternatives.length).toBeGreaterThan(0)
    const ohp = day5.exercises.find((e) => /overhead press/i.test(e.name))
    expect(ohp?.equipmentOptions).toEqual(['barbell', 'dumbbell'])
    expect(day5.supersets).toHaveLength(2)
    expect(day5.swaps[0]).toMatchObject({ when: expect.stringMatching(/shoulders/i) })
  })

  test('keeps the guidance around the workouts', async () => {
    const { program } = await loadV2()
    expect(program.progression?.stallWeeks).toBe(3)
    expect(program.milestones).toHaveLength(4)
    expect(program.guidance.warmup).toHaveLength(4)
    expect(program.guidance.supplements).toHaveLength(4)
    expect(program.guidance.notes.some((n) => /exercise order/i.test(n.title))).toBe(true)
  })

  test('matches all 41 exercises to the library with nothing left to review', async () => {
    const { program } = await loadV2()
    const matches = matchProgram(program, library)
    expect(matches).toHaveLength(41)
    expect(matches.filter((m) => m.status !== 'matched').map((m) => m.writtenName)).toEqual([])
    const draft = { program, matches }
    expect(blockingIssues(draft)).toEqual([])
    expect(summarize(draft).sessions).toBe(5)
  })
})

describe('prescription parsing', () => {
  test.each([
    ['4 × 6–10', { sets: 4, repsMin: 6, repsMax: 10, perSide: false, amrap: false }],
    ['3 x 8 / side', { sets: 3, repsMin: 8, repsMax: 8, perSide: true }],
    ['3 × max reps', { sets: 3, amrap: true }],
  ])('%s', (raw, expected) => {
    expect(parsePrescription(raw)).toMatchObject(expected)
  })

  test('rest', () => {
    expect(parseRestSeconds('90 sec')).toBe(90)
    expect(parseRestSeconds('2 min')).toBe(120)
  })

  test('alternatives and equipment in names', () => {
    expect(splitExerciseName('Pull-Ups or Lat Pulldown')).toMatchObject({ name: 'Pull-Ups', alternatives: ['Lat Pulldown'] })
    expect(splitExerciseName('Hip Thrust (BB or machine)').name).toBe('Hip Thrust')
  })

  test('plain pasted text works too', () => {
    const program = parsePlanTextWithRules(
      normalizeText('## Day 1 — Legs\nMonday\n| Goblet Squat | 3 × 10 | 60 sec | |\n| Leg Curl | 3 × 12 | 45 sec | |')
    )
    expect(program.sessions).toHaveLength(1)
    expect(program.sessions[0].exercises.map((e) => e.name)).toEqual(['Goblet Squat', 'Leg Curl'])
  })
})

describe('matching', () => {
  test('normalizes common abbreviations', () => {
    expect(normalizeName('DB RDL')).toBe(normalizeName('Dumbbell Romanian Deadlift'))
    expect(normalizeName('Pull Ups')).toBe(normalizeName('pull-up'))
  })

  test('does not confuse different lifts', () => {
    const program = parsePlanTextWithRules('## Day 1 — Test\nMonday\n| Barbell Deadlift | 3 × 5 | 2 min | |\n| Zercher Carry Wobble | 3 × 5 | 2 min | |')
    const [deadlift, unknown] = matchProgram(program, library)
    const picked = library.find((e) => e.id === deadlift.exerciseId)
    expect(picked?.name ?? '').not.toMatch(/bench/i)
    expect(unknown.status).toBe('unmatched')
  })
})

describe('review warnings', () => {
  test('flags a session on a rest day and pending suggestions block approval', async () => {
    const { program } = await loadV2()
    const moved = { ...program, sessions: program.sessions.map((s, i) => (i === 0 ? { ...s, weekday: 3 } : s)) }
    const matches = matchProgram(moved, library)
    matches[0] = { ...matches[0], status: 'suggested' }
    const draft = { program: moved, matches }
    expect(collectWarnings(draft).some((w) => /rest day/i.test(w.message))).toBe(true)
    expect(blockingIssues(draft).length).toBeGreaterThan(0)
  })
})

describe('edge function stays in sync', () => {
  const fnDir = resolve(__dirname, '../../../../../supabase/functions/parse-plan')
  test('prompt and schema match the API copies (run pnpm edge:sync)', () => {
    expect(readFileSync(resolve(fnDir, 'prompt.ts'), 'utf8')).toBe(readFileSync(resolve(__dirname, 'prompt.ts'), 'utf8'))
    expect(JSON.parse(readFileSync(resolve(fnDir, 'program-schema.json'), 'utf8'))).toEqual(buildEdgeSchema())
  })
})

describe('parser wire schema', () => {
  it('stays within the structured-output limit of 16 union-typed fields', async () => {
    const { buildEdgeSchema } = await import('./edge-schema')
    let unions = 0
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (!n || typeof n !== 'object') return
      const o = n as Record<string, unknown>
      if (Array.isArray(o.anyOf) || Array.isArray(o.type)) unions++
      Object.values(o).forEach(walk)
    }
    walk(buildEdgeSchema())
    expect(unions).toBeLessThanOrEqual(16)
  })

  it('turns "" and -1 back into null, and keeps real values', async () => {
    const { fromWire } = await import('./edge-schema')
    const program = fromWire({
      name: 'P', goal: '', restWeekdays: [3],
      sessions: [{ name: 'Push', dayNumber: 1, weekday: -1, subtitle: '', estimatedMinutes: -1, note: 'n',
        exercises: [{ name: 'Row', section: '', sets: 3, repsMin: 8, repsMax: 10, perSide: false, amrap: false, restSeconds: 0, notes: '', alternatives: [], equipmentOptions: [], sourceText: 'x' }],
        supersets: [], swaps: [{ from: 'a', to: 'b', when: '' }] }],
      progression: null, milestones: [],
      guidance: { warmup: [], dailyTargets: [], supplements: [{ name: 'Creatine', dose: '5g', note: '' }], restDayNote: '', checkIn: null, notes: [] },
    })
    expect(program.goal).toBeNull()
    expect(program.sessions[0]).toMatchObject({ dayNumber: 1, weekday: null, subtitle: null, estimatedMinutes: null, note: 'n' })
    expect(program.sessions[0].exercises[0]).toMatchObject({ section: null, restSeconds: 0, notes: null })
    expect(program.sessions[0].swaps[0].when).toBeNull()
    expect(program.guidance.supplements[0]).toEqual({ name: 'Creatine', dose: '5g', note: null })
  })
})

describe('superset groups from the plan notes', () => {
  it('matches exercise names loosely and numbers the groups', async () => {
    const { supersetGroupOf } = await import('./service')
    const groups = [['Lateral Raises', 'Face Pull'], ['Hammer Curl', 'Pushdown']]
    expect(supersetGroupOf(groups, 'Lateral Raise')).toBe('S1')
    expect(supersetGroupOf(groups, 'Cable Pushdown')).toBe('S2')
    expect(supersetGroupOf(groups, 'Bench Press')).toBeNull()
  })
})
