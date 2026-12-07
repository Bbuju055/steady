import type { HistoryEntry, Plan, Session, WorkoutLog } from '../api'
import { liftSessions, type LiftSession } from '../lift-stats'
import { increment, stalled, suggestNext, type WeightUnit } from '../progression'
import { dateKey, startOfWeek, weekSlots, workoutTime } from '../schedule'
import { displayName } from '../session-helpers'
import { BUSY_HOURS, OPEN_HOURS } from './lookahead'
import { readinessCall, readinessFacts, type Readiness } from './readiness'

/**
 * "Steady reads your week": the rules half. Pure functions that look at the plan and the logs and
 * decide whether there is one thing worth saying right now, and what the facts are. The model only
 * phrases a signal; it never decides one. No signal means no line: better quiet than generic.
 */

export type Moment = 'pre' | 'post' | 'rest'

export type SignalKind =
  | 'post_record'
  | 'post_climb'
  | 'post_easy_again'
  | 'post_week_complete'
  | 'post_hard'
  | 'post_baseline'
  | 'post_watch'
  | 'pre_first'
  | 'pre_comeback'
  | 'pre_stall'
  | 'pre_add_weight'
  | 'pre_last_hard'
  | 'pre_watch'
  | 'pre_readiness_low'
  | 'pre_short_sleep'
  | 'rest_week_done'
  | 'rest_next_tomorrow'
  | 'rest_busy_tomorrow'

export const SIGNAL_KINDS: readonly SignalKind[] = [
  'post_record', 'post_climb', 'post_easy_again', 'post_week_complete', 'post_hard', 'post_baseline', 'post_watch',
  'pre_first', 'pre_comeback', 'pre_stall', 'pre_add_weight', 'pre_last_hard', 'pre_watch',
  'pre_readiness_low', 'pre_short_sleep',
  'rest_week_done', 'rest_next_tomorrow', 'rest_busy_tomorrow',
]

/**
 * Signals built from Apple Health or calendar facts. Their lines are written on the phone from
 * the hand-written templates and never sent to the model, so those readings stay on the device.
 */
export const LOCAL_KINDS: ReadonlySet<SignalKind> = new Set(['pre_readiness_low', 'pre_short_sleep', 'rest_busy_tomorrow'])

export type Facts = Record<string, string | number | boolean | null>

export interface Signal {
  kind: SignalKind
  moment: Moment

  priority: number

  facts: Facts
  /** The session the signal is about, for one-tap actions on the line. Never sent to the model. */
  sessionId?: string
}

export interface WeekReadInput {
  now: Date
  plan: Plan
  unit: WeightUnit

  workouts: WorkoutLog[]

  history: Record<string, HistoryEntry[]>

  nextSession?: Session | null

  readiness?: Readiness | null

  busy?: Record<string, number> | null

  watched?: string[]
}

export interface WeekRead {
  moment: Moment

  session: Session | null
  signal: Signal | null
}

const DAY = 86_400_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const unitLabel = (u: WeightUnit) => (u === 'KG' ? 'kg' : 'lb')
const finished = (w: WorkoutLog) => !!w.completedAt
const byNewest = (a: WorkoutLog, b: WorkoutLog) => (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt)

/** Which moment it is, and which session it's about. */
export function currentMoment(input: Pick<WeekReadInput, 'now' | 'plan' | 'workouts' | 'nextSession'>): { moment: Moment; session: Session | null; workout: WorkoutLog | null } {
  const { now, plan } = input
  const today = dateKey(now)
  const done = input.workouts.filter(finished).sort(byNewest)
  const doneToday = done.find((w) => dateKey(new Date(workoutTime(w)!)) === today)
  if (doneToday) return { moment: 'post', session: plan.sessions.find((s) => s.id === doneToday.sessionId) ?? null, workout: doneToday }
  const todaySession = plan.scheduleMode === 'ROTATION' ? (input.nextSession ?? null) : todaysTrainingSession(plan, now, input.workouts)
  if (todaySession) return { moment: 'pre', session: todaySession, workout: null }
  return { moment: 'rest', session: null, workout: null }
}

/**
 * The training session on a fixed week's day, counting moves, skips and carried-over sessions.
 * With workouts, a session already done earlier in the week (a moved week start carries those
 * over) no longer holds its day: the day is covered, as the Today screen and Plan tab show it.
 */
export function todaysTrainingSession(plan: Plan, now: Date, workouts?: WorkoutLog[]): Session | null {
  const today = dateKey(now)
  const mine = workouts?.filter((w) => finished(w) && w.planId === plan.id) ?? []
  return (
    weekSlots(plan, startOfWeek(now, plan.weekStartsOn), mine).find(
      (s) => !s.skip && !s.carriedTo && s.date && dateKey(s.date) === today && (s.doneAt === undefined || dateKey(new Date(s.doneAt)) === today)
    )?.session ?? null
  )
}

/**
 * How the plan's current week is going: sessions done and sessions the week holds. Fixed days
 * count places, so a session done twice counts once, a skipped one drops out of the week, and
 * one carried over from last week adds to it.
 */
export function weekProgress(plan: Plan, workouts: WorkoutLog[], now: Date): { done: number; planned: number } {
  const start = startOfWeek(now, plan.weekStartsOn)
  const mine = workouts.filter((w) => finished(w) && w.planId === plan.id)
  if (plan.scheduleMode === 'ROTATION') {
    return { done: mine.filter((w) => workoutTime(w)! >= start.getTime()).length, planned: plan.daysPerWeek }
  }
  const slots = weekSlots(plan, start, mine).filter((s) => !s.carriedTo && (s.doneAt !== undefined || (!s.skip && !s.beforeStart)))
  return { done: slots.filter((s) => s.doneAt !== undefined).length, planned: slots.length }
}

/** The one thing worth saying now, or null. */
export function readWeek(input: WeekReadInput): WeekRead {
  const { moment, session, workout } = currentMoment(input)
  let candidates =
    moment === 'post' && session && workout ? postSignals(input, session, workout)
    : moment === 'pre' && session ? preSignals(input, session)
    : moment === 'rest' ? restSignals(input)
    : []
  if (session && moment !== 'rest' && input.watched?.length) candidates = leadWithWatched(input, session, moment, candidates)
  const top = candidates.sort((a, b) => b.priority - a.priority)[0] ?? null
  const signal = top && session && moment !== 'rest' ? { ...top, sessionId: session.id } : top
  return { moment, session, signal }
}

function lifts(input: WeekReadInput, session: Session) {
  const kg = input.unit === 'KG'
  return session.exercises.map((e) => ({ item: e, name: displayName(e), sessions: liftSessions(input.history[e.exerciseId] ?? [], kg) }))
}

const isToday = (iso: string, now: Date) => dateKey(new Date(iso)) === dateKey(now)

function previousOfSession(workouts: WorkoutLog[], sessionId: string, beforeId?: string): WorkoutLog | null {
  return workouts.filter((w) => finished(w) && w.sessionId === sessionId && w.id !== beforeId).sort(byNewest)[0] ?? null
}

const WATCH_CEILING = 89

/**
 * The person asked Steady to watch some lifts. When one is in the session, the line is about it:
 * a signal already about that lift moves up (and says it's watched), otherwise a watch line is
 * added. A record on any lift still wins after a session; it's the bigger news.
 */
function leadWithWatched(input: WeekReadInput, session: Session, moment: Moment, candidates: Signal[]): Signal[] {
  const all = lifts(input, session)
  const order = input.watched!
  const inSession = all
    .filter((l) => order.includes(l.item.exerciseId))
    .sort((a, b) => order.indexOf(a.item.exerciseId) - order.indexOf(b.item.exerciseId))
  if (!inSession.length) return candidates
  const names = new Set(inSession.map((l) => l.name))
  let about = false
  const out = candidates.map((c) => {
    if (typeof c.facts.lift !== 'string' || !names.has(c.facts.lift)) return c
    about = true
    return { ...c, priority: c.priority >= WATCH_CEILING ? c.priority : Math.min(c.priority + 20, WATCH_CEILING), facts: { ...c.facts, watched: true } }
  })
  if (about) return out
  const u = unitLabel(input.unit)
  const lift = inSession[0]
  const e = lift.item
  if (moment === 'pre') {
    const last = lift.sessions.at(-1)
    const next = last ? suggestNext({ sets: e.sets, repsMin: e.repsMin, repsMax: e.repsMax, amrap: e.amrap, movementPattern: e.exercise.movementPattern }, last.sets, input.unit, input.plan.progressionRules) : null
    out.push({
      kind: 'pre_watch', moment: 'pre', priority: 88,
      facts: {
        session: session.name, lift: lift.name, unit: u,
        lastWeight: last && last.weight > 0 ? last.weight : null,
        lastReps: last ? last.sets.map((s) => s.reps).join('/') : null,
        today: next ? next.weight : last && last.weight > 0 ? last.weight : null,
        repsTop: e.amrap ? null : e.repsMax, sets: e.sets,
      },
    })
  } else {
    const today = lift.sessions.filter((s) => isToday(s.date, input.now))
    const before = lift.sessions.filter((s) => !isToday(s.date, input.now)).at(-1)
    const now = today.at(-1)
    if (now) {
      out.push({
        kind: 'post_watch', moment: 'post', priority: 88,
        facts: {
          session: session.name, lift: lift.name, unit: u,
          weight: now.weight > 0 ? now.weight : null, reps: now.sets.map((s) => s.reps).join('/'),
          previousWeight: before && before.weight > 0 ? before.weight : null, previousReps: before ? before.sets.map((s) => s.reps).join('/') : null,
        },
      })
    }
  }
  return out
}

function postSignals(input: WeekReadInput, session: Session, workout: WorkoutLog): Signal[] {
  const { now, unit } = input
  const u = unitLabel(unit)
  const out: Signal[] = []
  const all = lifts(input, session)

  for (const lift of all) {
    const today = lift.sessions.filter((s) => isToday(s.date, now))
    const before = lift.sessions.filter((s) => !isToday(s.date, now))
    const bestToday = best(today)
    const bestBefore = best(before)
    if (bestToday && bestBefore && (bestToday.best.e1rm ?? 0) > (bestBefore.best.e1rm ?? Infinity)) {
      out.push({
        kind: 'post_record', moment: 'post', priority: 100,
        facts: { session: session.name, lift: lift.name, weight: bestToday.best.weight, reps: bestToday.best.reps, unit: u, previousWeight: bestBefore.best.weight, previousReps: bestBefore.best.reps, previousDate: dateKey(new Date(bestBefore.date)) },
      })
      break
    }
  }

  const climbs = all
    .map((lift) => ({ lift, climb: climbOver(lift.sessions, now) }))
    .filter((c) => c.climb && c.climb.change >= increment(c.lift.item.exercise.movementPattern, unit, input.plan.progressionRules))
    .sort((a, b) => b.climb!.change / b.climb!.from - a.climb!.change / a.climb!.from)
  const top = climbs[0]
  if (top?.climb) {
    out.push({
      kind: 'post_climb', moment: 'post', priority: 80,
      facts: { session: session.name, lift: top.lift.name, from: top.climb.from, to: top.climb.to, change: top.climb.change, unit: u, weeks: top.climb.weeks },
    })
  }

  const previous = previousOfSession(input.workouts, session.id, workout.id)
  if (workout.feeling === 'EASY' && previous?.feeling === 'EASY') {
    out.push({ kind: 'post_easy_again', moment: 'post', priority: 70, facts: { session: session.name } })
  }

  const week = weekProgress(input.plan, input.workouts, now)
  if (week.planned > 1 && week.done === week.planned) {
    out.push({ kind: 'post_week_complete', moment: 'post', priority: 65, facts: { session: session.name, done: week.done, planned: week.planned } })
  }

  if (workout.feeling === 'HARD') {
    const since = now.getTime() - 14 * DAY
    const hardLately = input.workouts.filter((w) => finished(w) && w.feeling === 'HARD' && new Date(w.completedAt!).getTime() >= since).length
    out.push({ kind: 'post_hard', moment: 'post', priority: 60, facts: { session: session.name, hardInTwoWeeks: hardLately } })
  }

  // The first time this session is done, nothing can be compared yet, so say what it set: the
  // starting weights. Quiet only once there is history to read.
  const firstTime = !previous && all.every((lift) => lift.sessions.every((s) => isToday(s.date, now)))
  if (firstTime) {
    const logged = all.map((lift) => ({ lift, today: best(lift.sessions.filter((s) => isToday(s.date, now))) })).filter((l) => l.today)
    const lead = logged.find((l) => l.today!.best.weight > 0)
    out.push({
      kind: 'post_baseline', moment: 'post', priority: 45,
      facts: lead
        ? { session: session.name, lift: lead.lift.name, weight: lead.today!.best.weight, reps: lead.today!.best.reps, unit: u, lifts: logged.length }
        : { session: session.name, lift: null, weight: null, reps: null, unit: u, lifts: logged.length },
    })
  }
  return out
}

function best(sessions: LiftSession[]): LiftSession | null {
  let top: LiftSession | null = null
  for (const s of sessions) if (s.best.e1rm != null && (!top || s.best.e1rm > (top.best.e1rm ?? -1))) top = s
  return top
}

/** Working weight now against the session closest to four weeks ago, if there are at least three sessions. */
export function climbOver(sessions: LiftSession[], now: Date, days = 28): { from: number; to: number; change: number; weeks: number } | null {
  if (sessions.length < 3) return null
  const last = sessions.at(-1)!
  if (last.weight <= 0) return null
  const cutoff = now.getTime() - days * DAY
  const before = [...sessions].reverse().find((s) => new Date(s.date).getTime() <= cutoff) ?? sessions[0]
  if (before === last || before.weight <= 0 || last.weight <= before.weight) return null
  const weeks = Math.max(1, Math.round((new Date(last.date).getTime() - new Date(before.date).getTime()) / (7 * DAY)))
  return { from: before.weight, to: last.weight, change: Math.round((last.weight - before.weight) * 100) / 100, weeks }
}

function preSignals(input: WeekReadInput, session: Session): Signal[] {
  const { now, unit } = input
  const u = unitLabel(unit)
  const out: Signal[] = []
  const done = input.workouts.filter(finished).sort(byNewest)

  if (done.length === 0) {
    out.push({ kind: 'pre_first', moment: 'pre', priority: 95, facts: { session: session.name, firstLift: session.exercises[0] ? displayName(session.exercises[0]) : null, exercises: session.exercises.length, minutes: session.estimatedMinutes } })
    return out
  }

  const daysAway = Math.floor((now.getTime() - new Date(done[0].completedAt!).getTime()) / DAY)

  if (daysAway >= (input.plan.daysPerWeek >= 3 ? 7 : 10)) {
    out.push({ kind: 'pre_comeback', moment: 'pre', priority: 90, facts: { session: session.name, daysAway } })
  }

  // Readiness: only when the numbers agree; the session itself stays the person's call.
  const call = input.readiness ? readinessCall(input.readiness) : null
  if (call === 'low') {
    out.push({ kind: 'pre_readiness_low', moment: 'pre', priority: 92, facts: { session: session.name, ...readinessFacts(input.readiness!) } })
  } else if (call === 'short_sleep') {
    const f = readinessFacts(input.readiness!)
    out.push({ kind: 'pre_short_sleep', moment: 'pre', priority: 55, facts: { session: session.name, sleepHours: f.sleepHours, usualSleepHours: f.usualSleepHours } })
  }

  const all = lifts(input, session)
  const stallWeeks = input.plan.progressionRules?.stallWeeks ?? 3
  for (const lift of all) {
    const stall = stalled(lift.sessions.map((s) => ({ date: s.date, weight: s.weight })), stallWeeks, now)
    if (stall) {
      const alt = lift.item.alternativeExercise?.name ?? null
      out.push({ kind: 'pre_stall', moment: 'pre', priority: 85, facts: { session: session.name, lift: lift.name, weight: stall.weight, unit: u, weeks: stall.weeks, alternative: alt } })
      break
    }
  }

  const due = all
    .map((lift) => {
      const last = lift.sessions.at(-1)
      if (!last) return null
      const e = lift.item
      const s = suggestNext({ sets: e.sets, repsMin: e.repsMin, repsMax: e.repsMax, amrap: e.amrap, movementPattern: e.exercise.movementPattern }, last.sets, unit, input.plan.progressionRules)
      return s?.kind === 'increase' ? { name: lift.name, from: s.from, to: s.weight } : null
    })
    .filter((d): d is { name: string; from: number; to: number } => !!d)
  if (due.length) {
    out.push({ kind: 'pre_add_weight', moment: 'pre', priority: 75, facts: { session: session.name, lift: due[0].name, from: due[0].from, to: due[0].to, unit: u, othersDue: due.length - 1 } })
  }

  const previous = previousOfSession(input.workouts, session.id)
  if (previous?.feeling === 'HARD') {
    out.push({ kind: 'pre_last_hard', moment: 'pre', priority: 50, facts: { session: session.name, lastDate: dateKey(new Date(previous.completedAt!)) } })
  }
  return out
}

function restSignals(input: WeekReadInput): Signal[] {
  const { plan, now } = input
  const out: Signal[] = []
  const week = weekProgress(plan, input.workouts, now)
  if (week.planned > 1 && week.done >= week.planned) {
    out.push({ kind: 'rest_week_done', moment: 'rest', priority: 40, facts: { done: week.done, planned: week.planned } })
  }
  if (plan.scheduleMode !== 'ROTATION') {
    const tomorrow = new Date(now.getTime() + DAY)
    const next = todaysTrainingSession(plan, tomorrow, input.workouts)
    // Only within this week: tomorrow may already belong to the next one, with its own moves.
    const sameWeek = (d: Date) => startOfWeek(d, plan.weekStartsOn).getTime() === startOfWeek(now, plan.weekStartsOn).getTime()
    if (next && sameWeek(tomorrow)) {
      out.push({ kind: 'rest_next_tomorrow', moment: 'rest', priority: 20, facts: { session: next.name, exercises: next.exercises.length, done: week.done, planned: week.planned } })
      // A packed day tomorrow: say so the evening before, and name a clear day this week if there is one.
      const booked = input.busy?.[dateKey(tomorrow)]
      if (booked != null && booked >= BUSY_HOURS) {
        let openDay: string | null = null
        for (let i = 2; i < 7; i++) {
          const d = new Date(now.getTime() + i * DAY)
          if (!sameWeek(d)) break
          const free = input.busy?.[dateKey(d)]
          if (free != null && free <= OPEN_HOURS && !todaysTrainingSession(plan, d, input.workouts)) {
            openDay = WEEKDAYS[d.getDay()]
            break
          }
        }
        out.push({ kind: 'rest_busy_tomorrow', moment: 'rest', priority: 30, facts: { session: next.name, busyHours: Math.round(booked), openDay } })
      }
    }
  }
  return out
}

/** A stable key for caching one phrased line: same day, moment, kind and facts means the same line. */
export function signalKey(day: string, signal: Signal): string {
  const facts = Object.keys(signal.facts).sort().map((k) => `${k}=${signal.facts[k]}`).join('&')
  return `${day}|${signal.moment}|${signal.kind}|${facts}`
}
