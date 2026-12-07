import { describe, expect, it } from 'vitest'
import type { Exercise, HistoryEntry, Plan, Session, SessionExercise, WorkoutLog } from '../api'
import { voiceProblem } from '../../../../supabase/functions/read-week/voice'
import { readWeek, signalKey, SIGNAL_KINDS, type Signal } from './signals'
import { templateLine } from './templates'

// 2026-11-25 is a Wednesday (weekday 2). Times are local noon so dates never cross midnight.
const now = new Date('2026-11-25T12:00:00')
const DAY = 86_400_000
const ago = (days: number, hour = 0) => new Date(now.getTime() - days * DAY + hour * 3_600_000).toISOString()
const LB = 2.20462

const exercise = (id: string, name: string, pattern: Exercise['movementPattern']): Exercise => ({
  id, slug: id, name, movementPattern: pattern, muscleGroups: [], equipment: [], rationale: '', focusCues: [],
})
const item = (id: string, ex: Exercise, extra: Partial<SessionExercise> = {}): SessionExercise => ({
  id, exerciseId: ex.id, order: 0, customName: null, sets: 3, repsMin: 8, repsMax: 10, restSeconds: 90, perSide: false,
  amrap: false, section: null, notes: null, supersetGroup: null, suggestedWeightKg: null, exercise: ex, ...extra,
})
const session = (id: string, name: string, weekday: number, exercises: SessionExercise[]): Session =>
  ({ id, planId: 'p', name, dayIndex: weekday, weekday, kind: 'TRAINING', subtitle: null, note: null, estimatedMinutes: 60, focusAreas: [], options: null, exercises }) as Session

const bench = exercise('bench', 'Bench press', 'push_h')
const row = exercise('row', 'Cable row', 'pull_h')
const curl = exercise('curl', 'Curl', 'arms')
const push = session('s-push', 'Push', 2, [item('i-bench', bench, { alternativeExercise: exercise('db', 'Dumbbell press', 'push_h') })])
const pull = session('s-pull', 'Pull', 3, [item('i-row', row), item('i-curl', curl)])
const plan = {
  id: 'p', name: 'Five day', description: null, goal: null, source: 'IMPORT', weeksTotal: 12, daysPerWeek: 2, currentWeek: 3,
  currentVersion: 1, scheduleMode: 'FIXED', weekStartsOn: 0, weekMoves: null, startsOn: null, guidance: null,
  progressionRules: { kind: 'double', incrementLbCompound: 5, incrementLbIsolation: 2.5, stallWeeks: 3, rules: [] },
  milestones: null, sessions: [push, pull],
} as Plan

const workout = (id: string, sessionId: string, daysAgo: number, feeling: WorkoutLog['feeling'] = null): WorkoutLog => ({
  id, sessionId, planId: 'p', startedAt: ago(daysAgo, -1), completedAt: ago(daysAgo), exerciseLogs: [], feeling,
})

const entry = (daysAgo: number, lb: number, reps: number[]): HistoryEntry => ({
  workoutId: `h${daysAgo}`, date: ago(daysAgo), sets: reps.map((r) => ({ weightKg: lb / LB, reps: r })),
})
const read = (workouts: WorkoutLog[], history: Record<string, HistoryEntry[]> = {}, at = now, p: Plan = plan) =>
  readWeek({ now: at, plan: p, unit: 'LBS', workouts, history })

describe('reads your week: moments', () => {
  it("is 'pre' on a training day before the session, 'post' after it, 'rest' otherwise", () => {
    expect(read([workout('a', 's-pull', 6)]).moment).toBe('pre')
    expect(read([workout('a', 's-push', 0)]).moment).toBe('post')
    expect(read([workout('a', 's-push', 0)], {}, new Date(now.getTime() + 2 * DAY)).moment).toBe('rest')
  })

  it('counts a one-week move: Push moved to Thursday makes Wednesday a rest day', () => {
    const moved = { ...plan, weekMoves: [{ weekOf: '2026-11-23', sessionId: 's-push', weekday: 3 }] } as Plan
    expect(read([], {}, now, moved).moment).toBe('rest')
  })
})

describe('reads your week: a moved week start', () => {
  const moved = { ...plan, weekStartsOn: 2, weekAnchor: { carried: 2, from: '2026-11-23', to: '2026-11-25' } } as Plan

  it("doesn't call a session already done this week today's session", () => {
    expect(read([workout('a', 's-push', 2)], {}, now, moved).moment).toBe('rest')
  })

  it('still reads a session not yet done as today', () => {
    expect(read([workout('a', 's-pull', 2)], {}, now, moved)).toMatchObject({ moment: 'pre', session: { id: 's-push' } })
  })

  it("doesn't point at tomorrow's session when it was done earlier in the week", () => {
    expect(read([workout('a', 's-push', 2), workout('b', 's-pull', 2)], {}, now, moved).signal?.kind).not.toBe('rest_next_tomorrow')
    expect(read([workout('a', 's-push', 2)], {}, now, moved).signal).toMatchObject({ kind: 'rest_next_tomorrow', facts: { session: 'Pull' } })
  })
})

describe('reads your week: before a session', () => {
  it('welcomes a first session', () => {
    expect(read([]).signal).toMatchObject({ kind: 'pre_first', facts: { session: 'Push' } })
  })

  it('notices a long gap before anything else', () => {
    expect(read([workout('a', 's-pull', 12, 'HARD')]).signal).toMatchObject({ kind: 'pre_comeback', facts: { daysAway: 12 } })
  })

  it('names a stalled lift and the plan’s alternative', () => {
    const history = { bench: [entry(28, 135, [8, 8, 8]), entry(21, 135, [8, 8, 7]), entry(7, 135, [9, 8, 8])] }
    expect(read([workout('a', 's-push', 7)], history).signal).toMatchObject({
      kind: 'pre_stall', facts: { lift: 'Bench press', weight: 135, unit: 'lb', weeks: 4, alternative: 'Dumbbell press' },
    })
  })

  it('says when the weight goes up, by the plan’s increment', () => {
    const history = { bench: [entry(7, 135, [10, 10, 10])] }
    expect(read([workout('a', 's-push', 7)], history).signal).toMatchObject({ kind: 'pre_add_weight', facts: { lift: 'Bench press', from: 135, to: 140, othersDue: 0 } })
  })

  it('puts a low-readiness day ahead of the weight going up, and stays out of it when numbers disagree', () => {
    const history = { bench: [entry(7, 135, [10, 10, 10])] }
    const low = { sleep: { today: 5.5, baseline: 7.5 }, hrv: { today: 45, baseline: 60 }, resting: null }
    expect(readWeek({ now, plan, unit: 'LBS', workouts: [workout('a', 's-push', 7)], history, readiness: low }).signal).toMatchObject({
      kind: 'pre_readiness_low', facts: { session: 'Push', sleepHours: 5.5, usualSleepHours: 7.5, hrvPercentOfUsual: 75 },
    })
    const mixed = { ...low, hrv: { today: 70, baseline: 60 } }
    expect(readWeek({ now, plan, unit: 'LBS', workouts: [workout('a', 's-push', 7)], history, readiness: mixed }).signal?.kind).toBe('pre_add_weight')
  })

  it('marks the session a line is about, for one-tap actions', () => {
    const low = { sleep: { today: 5.5, baseline: 7.5 }, hrv: { today: 45, baseline: 60 }, resting: null }
    expect(readWeek({ now, plan, unit: 'LBS', workouts: [workout('a', 's-push', 7)], history: {}, readiness: low }).signal).toMatchObject({ kind: 'pre_readiness_low', sessionId: 's-push' })
  })

  it('stays quiet when there is nothing worth saying', () => {
    const history = { bench: [entry(7, 135, [9, 8, 8])] }
    expect(read([workout('a', 's-push', 7, 'RIGHT')], history).signal).toBeNull()
  })
})

describe('reads your week: after a session', () => {
  it('calls a record ahead of everything else', () => {
    const history = { bench: [entry(14, 135, [8, 8, 8]), entry(7, 135, [9, 9, 8]), entry(0, 140, [9, 8, 8])] }
    expect(read([workout('a', 's-push', 0, 'HARD')], history).signal).toMatchObject({
      kind: 'post_record', facts: { lift: 'Bench press', weight: 140, reps: 9, previousWeight: 135, previousReps: 9 },
    })
  })

  it('notices a climb over about four weeks', () => {
    const history = { bench: [entry(30, 125, [12, 12, 12]), entry(14, 130, [10, 10, 10]), entry(0, 135, [8, 8, 8])] }
    expect(read([workout('a', 's-push', 0)], history).signal).toMatchObject({ kind: 'post_climb', facts: { lift: 'Bench press', from: 125, to: 135, change: 10 } })
  })

  it('notices easy twice in a row, and a finished week', () => {
    expect(read([workout('b', 's-push', 0, 'EASY'), workout('a', 's-push', 7, 'EASY')]).signal?.kind).toBe('post_easy_again')
    const thursday = new Date(now.getTime() + DAY)
    const week = [workout('b', 's-pull', -1, 'RIGHT'), workout('a', 's-push', 0, 'RIGHT')]
    expect(read(week, {}, thursday).signal?.kind).toBe('post_week_complete')
  })

  it('says what a first session set, and stays quiet once there is history', () => {
    const today = { bench: [entry(0, 135, [8, 8, 7])] }
    expect(read([workout('a', 's-push', 0)], today).signal).toMatchObject({
      kind: 'post_baseline', facts: { session: 'Push', lift: 'Bench press', weight: 135, reps: 8, unit: 'lb', lifts: 1 },
    })
    const before = { bench: [entry(7, 135, [9, 8, 8]), entry(0, 135, [8, 8, 7])] }
    expect(read([workout('a', 's-push', 0)], before).signal).toBeNull()
  })
})

describe('reads your week: watched lifts', () => {
  const watch = (workouts: WorkoutLog[], history: Record<string, HistoryEntry[]>, watched: string[], at = now) =>
    readWeek({ now: at, plan, unit: 'LBS', workouts, history, watched }).signal

  it('moves a signal about a watched lift ahead of one about another lift, and says it is watched', () => {
    const thursday = new Date(now.getTime() + DAY)
    const history = {
      row: [entry(27, 100, [10, 10, 9]), entry(20, 100, [10, 9, 9]), entry(6, 100, [10, 10, 9])],
      curl: [entry(6, 30, [10, 10, 10])],
    }
    const workouts = [workout('a', 's-pull', 6)]
    expect(watch(workouts, history, [], thursday)?.kind).toBe('pre_stall')
    expect(watch(workouts, history, ['curl'], thursday)).toMatchObject({ kind: 'pre_add_weight', priority: 89, facts: { lift: 'Curl', watched: true } })
  })

  it("says last time's numbers and today's target when nothing else is about the watched lift", () => {
    const history = { bench: [entry(7, 135, [9, 8, 8])] }
    expect(watch([workout('a', 's-push', 7, 'RIGHT')], history, ['bench'])).toMatchObject({
      kind: 'pre_watch', facts: { lift: 'Bench press', lastWeight: 135, lastReps: '9/8/8', today: 135, repsTop: 10, sets: 3, unit: 'lb' },
    })
  })

  it('stays behind a comeback, and ignores watched lifts not in the session', () => {
    expect(watch([workout('a', 's-pull', 12)], {}, ['bench'])?.kind).toBe('pre_comeback')
    const history = { bench: [entry(7, 135, [9, 8, 8])] }
    expect(watch([workout('a', 's-push', 7, 'RIGHT')], history, ['curl'])).toBeNull()
  })

  it('compares today with last time after the session; a record still leads', () => {
    const history = { bench: [entry(7, 135, [9, 9, 8]), entry(0, 135, [9, 8, 8])] }
    expect(watch([workout('a', 's-push', 0)], history, ['bench'])).toMatchObject({
      kind: 'post_watch', facts: { lift: 'Bench press', weight: 135, reps: '9/8/8', previousWeight: 135, previousReps: '9/9/8' },
    })
    const record = { bench: [entry(14, 135, [8, 8, 8]), entry(7, 135, [9, 9, 8]), entry(0, 140, [9, 8, 8])] }
    expect(watch([workout('a', 's-push', 0)], record, ['bench'])).toMatchObject({ kind: 'post_record', facts: { watched: true } })
  })
})

describe('reads your week: rest days', () => {
  it('points at tomorrow inside the same week', () => {
    expect(read([], {}, new Date(now.getTime() - DAY)).signal).toMatchObject({ kind: 'rest_next_tomorrow', facts: { session: 'Push' } })
  })

  it('notices a packed day tomorrow and names a clear day later in the week', () => {
    const tuesday = new Date(now.getTime() - DAY)
    const busy = { '2026-11-25': 9.4, '2026-11-26': 0.5, '2026-11-27': 1 }
    expect(readWeek({ now: tuesday, plan, unit: 'LBS', workouts: [], history: {}, busy }).signal).toMatchObject({
      kind: 'rest_busy_tomorrow', facts: { session: 'Push', busyHours: 9, openDay: 'Friday' },
    })
    expect(readWeek({ now: tuesday, plan, unit: 'LBS', workouts: [], history: {}, busy: { '2026-11-25': 3 } }).signal?.kind).toBe('rest_next_tomorrow')
  })
})

describe('reads your week: lines', () => {
  const samples: Signal[] = [
    { kind: 'post_record', moment: 'post', priority: 0, facts: { session: 'Push', lift: 'Bench press', weight: 140, reps: 9, unit: 'lb', previousWeight: 135, previousReps: 9, previousDate: '2026-11-18' } },
    { kind: 'post_climb', moment: 'post', priority: 0, facts: { session: 'Push', lift: 'Bench press', from: 125, to: 135, change: 10, unit: 'lb', weeks: 4 } },
    { kind: 'post_easy_again', moment: 'post', priority: 0, facts: { session: 'Push' } },
    { kind: 'post_week_complete', moment: 'post', priority: 0, facts: { session: 'Pull', done: 5, planned: 5 } },
    { kind: 'post_hard', moment: 'post', priority: 0, facts: { session: 'Legs', hardInTwoWeeks: 1 } },
    { kind: 'post_hard', moment: 'post', priority: 0, facts: { session: 'Legs', hardInTwoWeeks: 3 } },
    { kind: 'post_baseline', moment: 'post', priority: 0, facts: { session: 'Legs — Heavy Compounds (Machine Focus)', lift: 'Belt squat', weight: 180, reps: 10, unit: 'lb', lifts: 9 } },
    { kind: 'post_baseline', moment: 'post', priority: 0, facts: { session: 'Legs — Heavy Compounds (Machine Focus)', lift: null, weight: null, reps: null, unit: 'lb', lifts: 3 } },
    { kind: 'pre_first', moment: 'pre', priority: 0, facts: { session: 'Push', exercises: 6, minutes: 60 } },
    { kind: 'pre_first', moment: 'pre', priority: 0, facts: { session: 'Back, Shoulders & Core', firstLift: 'Lat pulldown', exercises: 9, minutes: 55 } },
    { kind: 'pre_comeback', moment: 'pre', priority: 0, facts: { session: 'Push', daysAway: 9 } },
    { kind: 'pre_stall', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', weight: 135, unit: 'lb', weeks: 4, alternative: 'Dumbbell press' } },
    { kind: 'pre_stall', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', weight: 135, unit: 'lb', weeks: 4, alternative: null } },
    { kind: 'pre_add_weight', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', from: 135, to: 140, unit: 'lb', othersDue: 0 } },
    { kind: 'pre_add_weight', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', from: 135, to: 140, unit: 'lb', othersDue: 2 } },
    { kind: 'pre_last_hard', moment: 'pre', priority: 0, facts: { session: 'Legs', lastDate: '2026-11-18' } },
    { kind: 'pre_watch', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', unit: 'lb', lastWeight: 135, lastReps: '9/8/8', today: 135, repsTop: 10, sets: 3 } },
    { kind: 'pre_watch', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', unit: 'lb', lastWeight: 135, lastReps: '9/8/8', today: 135, repsTop: null, sets: 3 } },
    { kind: 'pre_watch', moment: 'pre', priority: 0, facts: { session: 'Core', lift: 'Hanging leg raise', unit: 'lb', lastWeight: null, lastReps: '12/10', today: null, repsTop: 12, sets: 2 } },
    { kind: 'pre_watch', moment: 'pre', priority: 0, facts: { session: 'Push', lift: 'Bench press', unit: 'lb', lastWeight: null, lastReps: null, today: null, repsTop: 10, sets: 3 } },
    { kind: 'post_watch', moment: 'post', priority: 0, facts: { session: 'Push', lift: 'Bench press', unit: 'lb', weight: 140, reps: '8/8/7', previousWeight: 135, previousReps: '10/10/10' } },
    { kind: 'post_watch', moment: 'post', priority: 0, facts: { session: 'Push', lift: 'Bench press', unit: 'lb', weight: 135, reps: '9/8/8', previousWeight: 135, previousReps: '9/9/8' } },
    { kind: 'post_watch', moment: 'post', priority: 0, facts: { session: 'Push', lift: 'Bench press', unit: 'lb', weight: 135, reps: '9/8/8', previousWeight: null, previousReps: null } },
    { kind: 'post_watch', moment: 'post', priority: 0, facts: { session: 'Core', lift: 'Plank', unit: 'lb', weight: null, reps: '60/45', previousWeight: null, previousReps: '50/40' } },
    { kind: 'pre_readiness_low', moment: 'pre', priority: 0, facts: { session: 'Legs', sleepHours: 5.5, usualSleepHours: 7.5, hrvPercentOfUsual: 78 } },
    { kind: 'pre_short_sleep', moment: 'pre', priority: 0, facts: { session: 'Legs', sleepHours: 5, usualSleepHours: 7 } },
    { kind: 'rest_week_done', moment: 'rest', priority: 0, facts: { done: 5, planned: 5 } },
    { kind: 'rest_next_tomorrow', moment: 'rest', priority: 0, facts: { session: 'Pull', exercises: 7, done: 2, planned: 5 } },
    { kind: 'rest_busy_tomorrow', moment: 'rest', priority: 0, facts: { session: 'Legs — Heavy Compounds (Machine Focus)', busyHours: 8, openDay: 'Thursday' } },
    { kind: 'rest_busy_tomorrow', moment: 'rest', priority: 0, facts: { session: 'Pull', busyHours: 7, openDay: null } },
  ]

  it('has a template for every signal kind, and every template passes the voice check', () => {
    expect(new Set(samples.map((s) => s.kind))).toEqual(new Set(SIGNAL_KINDS))
    for (const s of samples) expect([s.kind, voiceProblem(templateLine(s), s.facts, s.kind)]).toEqual([s.kind, null])
  })

  it('keys a line by day, kind and facts', () => {
    const a = samples[0]
    expect(signalKey('2026-11-25', a)).toBe(signalKey('2026-11-25', { ...a, facts: { ...a.facts } }))
    expect(signalKey('2026-11-25', a)).not.toBe(signalKey('2026-11-26', a))
  })
})

describe('voice check', () => {
  it('rejects fitness-app voice, health claims, long lines and invented numbers', () => {
    expect(voiceProblem('Crushed it today!')).toBe('exclamation mark')
    expect(voiceProblem('You crushed it today.')).toMatch(/banned/)
    expect(voiceProblem('Five hours of sleep and leg day. Watch for overtraining.')).toMatch(/overtrain/)
    expect(voiceProblem('Bench is up 10 lb in four weeks.', { change: 5 })).toMatch(/number not in the facts: 10/)
    expect(voiceProblem('Bench is up 10 lb in four weeks.', { change: 10 })).toBeNull()
    expect(voiceProblem('One. Two. Three.')).toBe('more than two sentences')
    expect(voiceProblem('Your regains are real.')).toBeNull()
  })

  it('rejects claims about what matters, and lines that name nothing', () => {
    const first = { session: 'Back, Shoulders & Core', exercises: 9, minutes: 55 }
    expect(voiceProblem('Nine exercises in 55 minutes. The first one is the only part that matters today, so start it.', first, 'pre_first')).toMatch(/banned phrase/)
    expect(voiceProblem('Nine exercises in 55 minutes. Start light.', first, 'pre_first')).toBe("doesn't name the session")
    expect(voiceProblem('First back, shoulders and core day. Start light.', first, 'pre_first')).toBeNull()
    expect(voiceProblem('First legs day logged.', { session: 'Legs — Heavy Compounds (Machine Focus)' }, 'post_baseline')).toBeNull()
    expect(voiceProblem('Up to 140 lb today.', { lift: 'Bench press', to: 140 }, 'pre_add_weight')).toBe("doesn't name the lift")
    expect(voiceProblem('Bench presses go up to 140 lb today.', { lift: 'Bench press', to: 140 }, 'pre_add_weight')).toBeNull()
  })
})
