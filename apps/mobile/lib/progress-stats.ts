import type { WorkoutSummary } from './api'
import type { LiftSession } from './lift-stats'
import { addDays, dateKey, startOfWeek, workoutTime } from './schedule'

const DAY = 86_400_000

function began(w: WorkoutSummary): number {
  return workoutTime(w) ?? new Date(w.startedAt).getTime()
}

function sessionCount(workouts: WorkoutSummary[]): number {
  return new Set(workouts.map((w) => `${w.sessionId}|${dateKey(new Date(began(w)))}`)).size
}

/** Finished workouts per week for the last `weeks` weeks, oldest first; the last entry is this week. */
export function weekCounts(workouts: WorkoutSummary[], weekStartsOn: number | null | undefined, now: Date, weeks = 8) {
  const thisWeek = startOfWeek(now, weekStartsOn)
  const starts = Array.from({ length: weeks }, (_, i) => addDays(thisWeek, -(weeks - 1 - i) * 7))
  return starts.map((start) => {
    const from = start.getTime()
    const to = addDays(start, 7).getTime()
    return { start, count: sessionCount(workouts.filter((w) => began(w) >= from && began(w) < to)) }
  })
}

/** Sets, volume and sessions this week and last week. */
export function weekTotals(workouts: WorkoutSummary[], weekStartsOn: number | null | undefined, now: Date) {
  const week = startOfWeek(now, weekStartsOn)
  const thisWeek = week.getTime()
  const sum = (from: number, to: number) => {
    const inWeek = workouts.filter((w) => began(w) >= from && began(w) < to)
    return { sessions: sessionCount(inWeek), sets: inWeek.reduce((n, w) => n + w.sets, 0), volumeKg: inWeek.reduce((n, w) => n + w.volumeKg, 0) }
  }
  return { thisWeek: sum(thisWeek, addDays(week, 7).getTime()), lastWeek: sum(addDays(week, -7).getTime(), thisWeek) }
}

/** Percent change from last week to this week, or null when there's nothing to compare with. */
export function percentChange(now: number, before: number): number | null {
  if (before <= 0) return null
  return Math.round(((now - before) / before) * 100)
}

export interface NewBest {
  exerciseId: string
  name: string
  weight: number
  reps: number
  e1rm: number
  date: string
}

/**
 * Personal records from the last `days` days: a session whose best estimated 1RM beats every
 * earlier session of that lift. A lift's very first session isn't a record; it has nothing to beat.
 */
export function newBests(lifts: { exerciseId: string; name: string; sessions: LiftSession[] }[], now: Date, days = 30, max = 3): NewBest[] {
  const since = now.getTime() - days * DAY
  const out: NewBest[] = []
  for (const lift of lifts) {
    let best = -1
    let record: NewBest | null = null
    for (const s of lift.sessions) {
      const e = s.best.e1rm
      if (e == null) continue
      if (best >= 0 && e > best && new Date(s.date).getTime() >= since) {
        record = { exerciseId: lift.exerciseId, name: lift.name, weight: s.best.weight, reps: s.best.reps, e1rm: e, date: s.date }
      }
      best = Math.max(best, e)
    }
    if (record) out.push(record)
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, max)
}

/** Working-weight change over the last `days` days, against the session closest before that window. */
export function liftChange(sessions: LiftSession[], now: Date, days = 28): number | null {
  const last = sessions.at(-1)
  if (!last || last.weight <= 0) return null
  const cutoff = now.getTime() - days * DAY
  const before = [...sessions].reverse().find((s) => new Date(s.date).getTime() <= cutoff) ?? sessions[0]
  if (before === last || before.weight <= 0) return null
  return Math.round((last.weight - before.weight) * 100) / 100
}
