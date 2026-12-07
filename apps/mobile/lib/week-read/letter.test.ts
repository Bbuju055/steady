import { describe, expect, it } from 'vitest'
import type { Exercise, HistoryEntry, Plan, Session, SessionExercise, WorkoutLog } from '../api'
import {
  letterFacts, letterProblem, letterWorthWriting, readSummary, scoreCalls, templateLetter, weekDays, weekdayName, type ShownLine,
} from '../../../../supabase/functions/read-week/letter'
import { letterExerciseIds, letterFresh, letterWeek, weekSummary } from './letter'

// 2026-11-25 is a Wednesday; the plan's week starts Monday, so the letter covers Nov 16 to 22.
const now = new Date('2026-11-25T12:00:00')
const LB = 2.20462
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).toISOString()

const exercise = (id: string, name: string): Exercise => ({ id, slug: id, name, movementPattern: 'push_h', muscleGroups: [], equipment: [], rationale: '', focusCues: [] })
const item = (id: string, ex: Exercise): SessionExercise => ({
  id, exerciseId: ex.id, order: 0, customName: null, sets: 3, repsMin: 8, repsMax: 10, restSeconds: 90, perSide: false,
  amrap: false, section: null, notes: null, supersetGroup: null, suggestedWeightKg: null, exercise: ex,
})
const bench = exercise('bench', 'Bench press')
const row = exercise('row', 'Cable row')
const push = { id: 's-push', planId: 'p', name: 'Push', dayIndex: 0, weekday: 0, kind: 'TRAINING', subtitle: null, note: null, estimatedMinutes: 60, focusAreas: [], options: null, exercises: [item('i-bench', bench)] } as Session
const pull = { id: 's-pull', planId: 'p', name: 'Pull', dayIndex: 3, weekday: 3, kind: 'TRAINING', subtitle: null, note: null, estimatedMinutes: 60, focusAreas: [], options: null, exercises: [item('i-row', row)] } as Session
const plan = {
  id: 'p', name: 'Five day', description: null, goal: null, source: 'IMPORT', weeksTotal: 12, daysPerWeek: 2, currentWeek: 3,
  currentVersion: 1, scheduleMode: 'FIXED', weekStartsOn: 0, weekMoves: null, startsOn: null, guidance: null,
  progressionRules: null, milestones: null, sessions: [push, pull],
} as Plan

const sets = (lb: number, reps: number[]) => reps.map((r) => ({ status: 'done' as const, reps: r, weightKg: lb / LB }))
const workout = (id: string, s: Session, day: string, exerciseId: string, lb: number, reps: number[], feeling: WorkoutLog['feeling'] = null): WorkoutLog => ({
  id, sessionId: s.id, planId: 'p', startedAt: at(day, 11), completedAt: at(day), exerciseLogs: [{ exerciseId, sets: sets(lb, reps) }], feeling,
})
const entry = (day: string, lb: number, reps: number[]): HistoryEntry => ({ workoutId: day, date: at(day), sets: reps.map((r) => ({ weightKg: lb / LB, reps: r })) })

const workouts = [
  workout('w1', push, '2026-11-16', 'bench', 140, [10, 9, 8], 'RIGHT'),
  workout('w2', pull, '2026-11-19', 'row', 120, [8, 8, 7], 'HARD'),
  workout('w3', push, '2026-11-23', 'bench', 145, [8, 8, 8]),
]
const history = {
  bench: [entry('2026-10-19', 125, [10, 10, 10]), entry('2026-10-26', 130, [10, 10, 10]), entry('2026-11-09', 135, [10, 10, 10]), entry('2026-11-16', 140, [10, 9, 8])],
  row: [entry('2026-11-12', 120, [8, 8, 8]), entry('2026-11-19', 120, [8, 8, 7])],
}

describe('weekly letter: the summary', () => {
  it('covers the week before this one', () => {
    expect(letterWeek(plan, now).weekOf).toBe('2026-11-16')
    expect(letterExerciseIds({ now, plan, workouts }).sort()).toEqual(['bench', 'row'])
  })

  it('summarizes sessions, records and climbs in the person’s unit', () => {
    const s = weekSummary({ now, plan, unit: 'LBS', workouts, history })!
    expect(s.done).toBe(2)
    expect(s.planned).toBe(2)
    expect(s.sessions.map((x) => [x.day, x.name, x.feeling])).toEqual([['2026-11-16', 'Push', 'RIGHT'], ['2026-11-19', 'Pull', 'HARD']])
    expect(s.sessions[0].lifts).toEqual([{ name: 'Bench press', weight: 140, sets: 3, inRange: true }])
    expect(s.sessions[1].lifts[0].inRange).toBe(false)
    expect(s.records).toEqual([{ lift: 'Bench press', weight: 140, reps: 10, day: '2026-11-16' }])
    expect(s.climbs[0]).toMatchObject({ lift: 'Bench press', from: 125, to: 140 })
    expect(readSummary(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(letterWorthWriting(s)).toBe(true)
  })

  it('stays quiet after a one-session week, and shows its entry only early in the week', () => {
    const s = weekSummary({ now, plan, unit: 'LBS', workouts: [workouts[0]], history })!
    expect(letterWorthWriting(s)).toBe(false)
    expect(letterFresh(plan, new Date('2026-11-24T09:00:00'))).toBe(true)
    expect(letterFresh(plan, now)).toBe(false)
  })

  it('rejects malformed summaries', () => {
    expect(readSummary({ weekOf: 'soon' })).toBeNull()
    expect(readSummary({ weekOf: '2026-11-16', unit: 'lb', planName: 'P', planned: 2, done: 2, sessions: [{ day: '2026-11-16', name: 'Push', feeling: 'GREAT', lifts: [] }] })).toBeNull()
  })
})

describe('weekly letter: watched lifts', () => {
  const watched = [{ exerciseId: 'row', name: 'Seated cable row' }, { exerciseId: 'curl', name: 'Curl' }]

  it('loads watched lifts and follows each across the week, using the plan’s name when it has one', () => {
    expect(letterExerciseIds({ now, plan, workouts, watched }).sort()).toEqual(['bench', 'curl', 'row'])
    const s = weekSummary({ now, plan, unit: 'LBS', workouts, history, watched })!
    expect(s.watched).toEqual([
      { lift: 'Cable row', thisWeek: [{ day: '2026-11-19', weight: 120, reps: 8, sets: 3, inRange: false }], before: { weight: 120, reps: 8 }, best: { weight: 120, reps: 8 } },
      { lift: 'Curl', thisWeek: [], before: null, best: null },
    ])
    expect(readSummary(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(weekSummary({ now, plan, unit: 'LBS', workouts, history })!.watched).toBeUndefined()
    const none = weekSummary({ now, plan, unit: 'LBS', workouts, history, watched: [] })!
    expect(none.watched).toEqual([])
    expect(readSummary(JSON.parse(JSON.stringify(none)))!.watched).toEqual([])
  })

  it('writes a sentence for each watched lift that passes the check, with room for it', () => {
    const s = weekSummary({ now, plan, unit: 'LBS', workouts, history, watched })!
    const text = templateLetter(s, [])
    expect(text).toContain('Cable row held at 120 lb')
    expect(text).toContain("Curl didn't come up this week")
    expect(letterProblem(text, letterFacts(s, []))).toBeNull()
  })

  it('rejects a malformed watched lift', () => {
    const s = weekSummary({ now, plan, unit: 'LBS', workouts, history, watched })!
    const bad = JSON.parse(JSON.stringify(s))
    bad.watched[0].thisWeek[0].weight = 'heavy'
    expect(readSummary(bad)).toBeNull()
  })

  it('never offers what Steady can’t do', () => {
    const facts = letterFacts(weekSummary({ now, plan, unit: 'LBS', workouts, history })!, [])
    expect(letterProblem("If there's a lift you want me watching closely, tell me and I'll follow it.", facts)).toMatch(/can't do: tell me/)
    expect(letterProblem('Let me know how Push goes.', facts)).toMatch(/can't do/)
    expect(letterProblem("Tap Watch on any lift and I'll follow it week to week.", facts)).toBeNull()
  })
})

describe('weekly letter: owning calls', () => {
  const summary = weekSummary({ now, plan, unit: 'LBS', workouts, history })!
  const line = (day: string, kind: string, facts: ShownLine['facts'], text: string): ShownLine => ({ day, kind, facts, text })

  it('scores weight calls, stalls and hard sessions, and leaves out calls with nothing logged after', () => {
    const calls = scoreCalls(summary, [
      line('2026-11-16', 'pre_add_weight', { lift: 'Bench press', to: 140 }, 'Bench press goes up to 140 lb today.'),
      line('2026-11-19', 'pre_stall', { lift: 'Cable row', weight: 120 }, 'Cable row has sat at 120 lb.'),
      line('2026-11-19', 'pre_last_hard', { session: 'Pull' }, 'Pull was hard last time.'),
      line('2026-11-21', 'pre_add_weight', { lift: 'Cable row', to: 125 }, 'Cable row goes up to 125 lb today.'),
      line('2026-11-09', 'pre_add_weight', { lift: 'Bench press', to: 135 }, 'Out of the week.'),
    ])
    expect(calls.map((c) => [c.kind, c.outcome])).toEqual([['pre_add_weight', 'held'], ['pre_stall', 'missed'], ['pre_last_hard', 'missed']])
    expect(calls[0].happened).toMatchObject({ lift: 'Bench press', target: 140, lifted: 140, weekday: 'Monday' })
  })

  it('writes a true hand-written letter that passes its own check', () => {
    const calls = scoreCalls(summary, [line('2026-11-16', 'pre_add_weight', { lift: 'Bench press', to: 145 }, 'Bench press goes up to 145 lb today.')])
    expect(calls[0].outcome).toBe('missed')
    const text = templateLetter(summary, calls)
    expect(text).toContain('Bench press hit 140 lb for 10')
    expect(text).toContain('145')
    expect(letterProblem(text, letterFacts(summary, calls))).toBeNull()
  })

  it('rejects letters with invented numbers, lists, cheerleading or too many paragraphs', () => {
    const facts = letterFacts(summary, [])
    expect(letterProblem('Bench press hit 150 lb.', facts)).toMatch(/number not in the facts: 150/)
    expect(letterProblem('Two sessions.\n\n- Bench\n- Row', facts)).toBe('formatting')
    expect(letterProblem('Great job this week.', facts)).toMatch(/banned/)
    expect(letterProblem('One.\n\nTwo.\n\nThree.\n\nFour.', facts)).toBe('more than three paragraphs')
    expect(letterProblem('Bench press hit 140 lb for 10, your best yet.', facts)).toBeNull()
  })

  it('knows its days', () => {
    expect(weekDays('2026-11-16')).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'])
    expect(weekdayName('2026-11-19')).toBe('Thursday')
  })
})
