import type { HistoryEntry, Plan, WorkoutLog } from '../api'
import { bestEver, liftSessions, type LiftSession } from '../lift-stats'
import { workingWeight, type WeightUnit } from '../progression'
import { dateKey, startOfWeek, workoutTime } from '../schedule'
import { displayName } from '../session-helpers'
import { fromKg } from '../units'
import type { WatchedLift, WeekSummary } from '../../../../supabase/functions/read-week/letter'
import { climbOver } from './signals'

/**
 * The weekly letter, app half: summarize the week that just ended from the plan and the logs.
 * Pure, so it is tested like the signals. The read-week function scores the week's calls against
 * this summary and writes the letter.
 */

export interface LetterInput {
  now: Date
  plan: Plan
  unit: WeightUnit
  workouts: WorkoutLog[]

  history: Record<string, HistoryEntry[]>

  watched?: { exerciseId: string; name: string }[]
}

const DAY = 86_400_000
const finished = (w: WorkoutLog) => !!w.completedAt

/** The week the letter covers: the one before the current week. */
export function letterWeek(plan: Pick<Plan, 'weekStartsOn'>, now: Date): { start: Date; end: Date; weekOf: string } {
  const end = startOfWeek(now, plan.weekStartsOn)
  const start = new Date(end)
  start.setDate(start.getDate() - 7)
  return { start, end, weekOf: dateKey(start) }
}

function within(workouts: WorkoutLog[], start: Date, end: Date): WorkoutLog[] {
  return workouts

    .filter((w) => finished(w) && workoutTime(w)! >= start.getTime() && workoutTime(w)! < end.getTime())
    .sort((a, b) => workoutTime(a)! - workoutTime(b)!)
}

/** Exercise ids logged in the letter's week, and the watched ones, for loading their history. */
export function letterExerciseIds(input: Pick<LetterInput, 'now' | 'plan' | 'workouts' | 'watched'>): string[] {
  const { start, end } = letterWeek(input.plan, input.now)
  const logged = within(input.workouts, start, end).flatMap((w) => w.exerciseLogs.map((e) => e.exerciseId))
  return [...new Set([...logged, ...(input.watched ?? []).map((w) => w.exerciseId)])]
}

function best(sessions: LiftSession[]): LiftSession | null {
  let top: LiftSession | null = null
  for (const s of sessions) if (s.best.e1rm != null && (!top || s.best.e1rm > (top.best.e1rm ?? -1))) top = s
  return top
}

/** The finished week as the letter sees it, or null when there is no plan week to write about. */
export function weekSummary(input: LetterInput): WeekSummary | null {
  const { plan, unit, now } = input
  const kg = unit === 'KG'
  const u = kg ? 'kg' : 'lb'
  const { start, end, weekOf } = letterWeek(plan, now)
  const week = within(input.workouts, start, end)
  const planned = plan.scheduleMode === 'ROTATION' ? plan.daysPerWeek : plan.sessions.filter((s) => s.kind === 'TRAINING').length

  const names = new Map<string, string>()
  const sessions = week.map((w) => {
    const session = plan.sessions.find((s) => s.id === w.sessionId)
    const lifts = w.exerciseLogs.flatMap((log) => {
      const item = session?.exercises.find((e) => e.exerciseId === log.exerciseId)
      if (!item) return []
      const sets = log.sets
        .filter((s) => s.status !== 'skipped' && typeof s.reps === 'number')
        .map((s) => ({ weight: fromKg(s.weightKg ?? 0, kg), reps: s.reps! }))
      if (!sets.length) return []
      const name = displayName(item)
      names.set(log.exerciseId, name)
      return [{ name, weight: workingWeight(sets), sets: sets.length, inRange: sets.every((s) => s.reps >= item.repsMin) }]
    })
    return { day: dateKey(new Date(workoutTime(w)!)), name: session?.name ?? w.session?.name ?? 'Workout', feeling: w.feeling ?? null, lifts }
  })

  const records: WeekSummary['records'] = []
  const climbs: WeekSummary['climbs'] = []
  const lastDay = new Date(end.getTime() - 1)
  for (const [id, name] of names) {
    const all = liftSessions((input.history[id] ?? []).filter((h) => new Date(h.date).getTime() < end.getTime()), kg)
    const inWeek = all.filter((s) => new Date(s.date).getTime() >= start.getTime())
    const before = all.filter((s) => new Date(s.date).getTime() < start.getTime())
    const top = best(inWeek)
    const prior = best(before)
    if (top && prior && (top.best.e1rm ?? 0) > (prior.best.e1rm ?? Infinity)) {
      records.push({ lift: name, weight: top.best.weight, reps: top.best.reps, day: dateKey(new Date(top.date)) })
    }
    const climb = climbOver(all, lastDay)
    if (climb && inWeek.length) climbs.push({ lift: name, from: climb.from, to: climb.to, weeks: climb.weeks })
  }

  // The week before, only when the logs reach back far enough to count it.
  const prevStart = new Date(start.getTime() - 7 * DAY)
  const oldest = input.workouts.filter(finished).map((w) => new Date(w.completedAt!).getTime()).sort((a, b) => a - b)[0]
  const lastWeek = oldest != null && oldest < prevStart.getTime() ? { done: within(input.workouts, prevStart, start).length, planned } : null

  const watched = input.watched?.slice(0, 3).map((w) => watchedInWeek(input, w, start, end))

  return {
    weekOf, unit: u, planName: plan.name, planned, done: week.length, sessions, records: records.slice(0, 5), climbs: climbs.slice(0, 5), lastWeek,
    ...(watched ? { watched } : {}),
  }
}

function watchedInWeek(input: LetterInput, w: { exerciseId: string; name: string }, start: Date, end: Date): WatchedLift {
  const kg = input.unit === 'KG'
  const item = input.plan.sessions.flatMap((s) => s.exercises).find((e) => e.exerciseId === w.exerciseId)
  const all = liftSessions((input.history[w.exerciseId] ?? []).filter((h) => new Date(h.date).getTime() < end.getTime()), kg)
  const inWeek = all.filter((s) => new Date(s.date).getTime() >= start.getTime())
  const before = all.filter((s) => new Date(s.date).getTime() < start.getTime()).at(-1)
  const top = bestEver(all)
  return {
    lift: item ? displayName(item) : w.name,
    thisWeek: inWeek.map((s) => ({
      day: dateKey(new Date(s.date)), weight: s.weight, reps: s.best.reps, sets: s.sets.length,
      inRange: item ? s.sets.every((x) => x.reps >= item.repsMin) : true,
    })),
    before: before ? { weight: before.weight, reps: before.best.reps } : null,
    best: top ? { weight: top.weight, reps: top.reps } : null,
  }
}

/** Show the letter's entry on Today for the first two days of a new week. */
export function letterFresh(plan: Pick<Plan, 'weekStartsOn'>, now: Date): boolean {
  return now.getTime() - startOfWeek(now, plan.weekStartsOn).getTime() < 2 * DAY
}
