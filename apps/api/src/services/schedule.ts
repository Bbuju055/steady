/**
 * How a plan's week runs. Pure functions, no I/O.
 *
 * Shared byte for byte by apps/api/src/services and apps/mobile/lib, so the phone and
 * the API agree on "what's next". schedule.test.ts fails if the two drift.
 *
 * Weekdays are 0 = Monday ... 6 = Sunday.
 */

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6
export type ScheduleMode = 'FIXED' | 'ROTATION'

export interface ScheduleSession {
  id: string
  dayIndex: number
  kind?: string | null
  weekday?: number | null
}

export interface ScheduleWorkout {
  sessionId: string
  completedAt: string | Date | null
  /** When it began. A finished workout counts on the day it started, so one that runs past midnight stays on its day. */
  startedAt?: string | Date | null
  /**
   * The time zone it was done in. It counts on the day the clock showed there, wherever the
   * phone is now: a Friday night workout in London stays on Friday after a flight to Tokyo.
   */
  timeZone?: string | null
}

/** A session moved to another weekday for one week only. `weekOf` is that week's first day, YYYY-MM-DD. */
export interface WeekMove {
  weekOf: string
  sessionId: string
  weekday: Weekday
  /**
   * Set when the session was carried over from an earlier week (that week's first day). It is
   * then an extra session in `weekOf`, on top of the session's own day that week, and the
   * earlier week shows it as moved on rather than missed.
   */
  from?: string
}

/** A session let go for one week: not done, on purpose, so it is never counted as missed. */
export interface WeekSkip {
  weekOf: string
  sessionId: string
  skip: true

  reason?: string
}

/** What the plan's weekMoves list holds: moves and skips, each for one week. */
export type WeekChange = WeekMove | WeekSkip

export interface SchedulePlan<S extends ScheduleSession> {
  scheduleMode?: ScheduleMode | null
  weekStartsOn?: number | null

  weekMoves?: WeekChange[] | null
  /** When the plan began. Days before it are never missed (a plan started mid-week). */
  activatedAt?: string | Date | null

  weekAnchor?: unknown
  sessions: S[]
}

/**
 * Left by a change of week start, so the change never costs anything already done: `carried`
 * program weeks were counted under the old start, and `from` is the first day (YYYY-MM-DD) of
 * the old week the change was made in. `to` is the first day of the new week the change fell in.
 * Workouts from `from` on count under the new start, and those done before `to` belong to that
 * new week: it is the same program week the old one was, so the change never adds a week either.
 */
export interface WeekAnchor {
  carried: number
  from: string

  to?: string
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

export function parseWeekAnchor(value: unknown): WeekAnchor | null {
  if (!value || typeof value !== 'object') return null
  const { carried, from } = value as Record<string, unknown>
  if (typeof carried !== 'number' || !Number.isInteger(carried) || carried < 0) return null
  if (typeof from !== 'string' || !DAY_KEY.test(from)) return null
  const { to } = value as Record<string, unknown>
  return typeof to === 'string' && DAY_KEY.test(to) ? { carried, from, to } : { carried, from }
}

export const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6]

export function isWeekday(value: unknown): value is Weekday {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6
}

/** Monday = 0 for a JS date, in the device's (or server's) local time. */
export function weekdayOf(date: Date): Weekday {
  return ((date.getDay() + 6) % 7) as Weekday
}

/** The seven weekdays in the order the user's week runs, e.g. Saturday first. */
export function weekOrder(weekStartsOn: number | null | undefined): Weekday[] {
  const start = isWeekday(weekStartsOn) ? weekStartsOn : 0
  return WEEKDAYS.map((d) => ((start + d) % 7) as Weekday)
}

/** Position of a weekday inside the user's week: 0 for the start day. */
export function weekPosition(day: number, weekStartsOn: number | null | undefined): number {
  const start = isWeekday(weekStartsOn) ? weekStartsOn : 0
  return (day - start + 7) % 7
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

/** Reads stored one-week moves (not skips), dropping anything malformed. */
export function parseWeekMoves(value: unknown): WeekMove[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((m): WeekMove[] => {
    if (typeof m !== 'object' || m === null || m.skip === true) return []
    if (typeof m.weekOf !== 'string' || typeof m.sessionId !== 'string' || !isWeekday(m.weekday)) return []
    const move: WeekMove = { weekOf: m.weekOf, sessionId: m.sessionId, weekday: m.weekday }
    if (typeof m.from === 'string' && DATE_KEY.test(m.from)) move.from = m.from
    return [move]
  })
}

/** Reads stored one-week skips, dropping anything malformed. */
export function parseWeekSkips(value: unknown): WeekSkip[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((m): WeekSkip[] => {
    if (typeof m !== 'object' || m === null || m.skip !== true) return []
    if (typeof m.weekOf !== 'string' || typeof m.sessionId !== 'string') return []
    const skip: WeekSkip = { weekOf: m.weekOf, sessionId: m.sessionId, skip: true }
    if (typeof m.reason === 'string' && m.reason.trim()) skip.reason = m.reason.trim().slice(0, 120)
    return [skip]
  })
}

/** Every one-week change worth keeping: moves, carried sessions and skips. */
export function parseWeekChanges(value: unknown): WeekChange[] {
  return [...parseWeekMoves(value), ...parseWeekSkips(value)]
}

/** A local date as YYYY-MM-DD. */
export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local midnight of a YYYY-MM-DD key. */
export function dateFromKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** The same local time `n` days later (calendar days, so daylight saving never shifts the day). */
export function addDays(d: Date, n: number): Date {
  const out = new Date(d)
  out.setDate(out.getDate() + n)
  return out
}

/** The weekday a session sits on in the week containing `now`, counting one-week moves. */
export function weekdayThisWeek<S extends ScheduleSession>(plan: SchedulePlan<S>, session: S, now: Date = new Date()): number | null {
  const weekOf = dateKey(startOfWeek(now, plan.weekStartsOn))
  const move = parseWeekMoves(plan.weekMoves).find((m) => m.weekOf === weekOf && m.sessionId === session.id && !m.from)
  return move ? move.weekday : isWeekday(session.weekday) ? session.weekday : null
}

/** Midnight (local) of the day the current week started. */
export function startOfWeek(now: Date, weekStartsOn: number | null | undefined): Date {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - weekPosition(weekdayOf(now), weekStartsOn))
  return d
}

/**
 * Which week of the program `now` falls in. Week 1 is the week of the first finished workout on
 * the plan (by the plan's week start), so a plan imported early still starts when training does.
 * After that only weeks with at least one workout count: a week off (sick, travelling) pauses
 * the program instead of eating a week of it. Clamped to the program length.
 *
 * `workoutTimes` are when the plan's finished workouts happened (see workoutTime), local time.
 */
export function planWeek(
  workoutTimes: ReadonlyArray<Date | number>,
  weekStartsOn: number | null | undefined,
  weeksTotal: number,
  now: Date = new Date(),
  anchor: WeekAnchor | null = null
): number {
  const thisWeek = startOfWeek(now, weekStartsOn).getTime()
  // After a change of week start, the weeks counted before it stay counted, and only
  // workouts from the old week of the change on are counted again under the new start. Those
  // done before the new week the change fell in are counted in that week: it's the same
  // program week, so they don't make a week of their own.
  const since = anchor ? dateFromKey(anchor.from).getTime() : -Infinity
  const joined = anchor?.to ? dateFromKey(anchor.to).getTime() : since
  const pastWeeks = new Set<string>()
  for (const t of workoutTimes) {
    const d = new Date(t).getTime()
    if (Number.isNaN(d) || d < since) continue
    const at = Math.max(d, joined)
    if (at >= thisWeek) continue
    pastWeeks.add(dateKey(startOfWeek(new Date(at), weekStartsOn)))
  }
  return Math.min((anchor?.carried ?? 0) + pastWeeks.size + 1, Math.max(1, weeksTotal))
}

function trainingSessions<S extends ScheduleSession>(sessions: S[]): S[] {
  return sessions.filter((s) => s.kind !== 'REST').sort((a, b) => a.dayIndex - b.dayIndex)
}

const clocks = new Map<string, Intl.DateTimeFormat>()

/**
 * The wall-clock time in `timeZone` at instant `d`, as a Date whose local fields (getDay,
 * getHours...) show it. Comparing such dates compares what the clocks there showed.
 */
export function wallClock(d: Date, timeZone: string): Date {
  let clock = clocks.get(timeZone)
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    clocks.set(timeZone, clock)
  }
  const parts: Record<string, number> = {}
  for (const p of clock.formatToParts(d)) if (p.type !== 'literal') parts[p.type] = Number(p.value)
  const out = new Date(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second, d.getMilliseconds())
  if (Number.isNaN(out.getTime())) throw new RangeError(`No clock for ${timeZone}`)
  return out
}

function onItsClock(t: number, zone: string | null | undefined): number {
  if (!zone) return t
  try {
    return wallClock(new Date(t), zone).getTime()
  } catch {
    return t
  }
}

function completedTime(w: ScheduleWorkout): number | null {
  if (!w.completedAt) return null
  const t = new Date(w.completedAt).getTime()
  return Number.isNaN(t) ? null : onItsClock(t, w.timeZone)
}

/**
 * When a finished workout counts: the moment it started (falling back to when it finished).
 * Null while it's still going. A workout begun at 11:30 PM and finished after midnight, or one
 * begun on the last night of the week, belongs to the day and week it began, on the clock
 * where it was done (see ScheduleWorkout.timeZone).
 */
export function workoutTime(w: ScheduleWorkout): number | null {
  const done = completedTime(w)
  if (done === null) return null
  const t = w.startedAt ? new Date(w.startedAt).getTime() : NaN
  return Number.isNaN(t) ? done : Math.min(onItsClock(t, w.timeZone), done)
}

/**
 * The session to do next.
 *
 * FIXED: today's session if it isn't done, else the next one later in the week, else the
 * first one of next week (see nextUp). A missed day is never "next": the app offers it
 * separately (see missedSlots). Rest days are never next.
 *
 * ROTATION: the training session after the last one completed, wrapping around.
 * Weekdays are ignored.
 */
export function nextSession<S extends ScheduleSession>(
  plan: SchedulePlan<S>,
  workouts: ScheduleWorkout[],
  now: Date = new Date()
): S | null {
  const training = trainingSessions(plan.sessions)
  if (training.length === 0) return null

  if (plan.scheduleMode === 'ROTATION') {
    const ids = new Set(training.map((s) => s.id))
    let last: { sessionId: string; t: number } | null = null
    for (const w of workouts) {
      const t = completedTime(w)
      if (t === null || !ids.has(w.sessionId)) continue
      if (!last || t > last.t) last = { sessionId: w.sessionId, t }
    }
    if (!last) return training[0]
    const i = training.findIndex((s) => s.id === last.sessionId)
    return training[(i + 1) % training.length]
  }

  return nextUp(plan, workouts, now)?.session ?? null
}

/**
 * Put training sessions on the chosen weekdays, in dayIndex order. Rest sessions take
 * the remaining days in week order. Returns sessionId -> weekday; a session left over
 * (more sessions than days) gets null and still runs in dayIndex order.
 */
export function assignWeekdays<S extends ScheduleSession>(
  sessions: S[],
  trainingDays: number[],
  weekStartsOn: number | null | undefined
): Map<string, Weekday | null> {
  const byWeek = (a: Weekday, b: Weekday) => weekPosition(a, weekStartsOn) - weekPosition(b, weekStartsOn)
  const days = [...new Set(trainingDays.filter(isWeekday))].sort(byWeek)
  const restDays = weekOrder(weekStartsOn).filter((d) => !days.includes(d))
  const out = new Map<string, Weekday | null>()
  trainingSessions(sessions).forEach((s, i) => out.set(s.id, days.at(i) ?? null))
  sessions
    .filter((s) => s.kind === 'REST')
    .sort((a, b) => a.dayIndex - b.dayIndex)
    .forEach((s, i) => out.set(s.id, restDays.at(i) ?? null))
  return out
}

/** One training session's place in one week. */
export interface Slot<S extends ScheduleSession> {
  session: S

  weekOf: string

  date: Date | null

  moved: boolean

  carriedFrom?: string
  /** This week's session was carried into this later week, so it isn't missed here. */
  carriedTo?: string

  skip?: WeekSkip

  doneAt?: number
  /** On a day before the plan began, so it was never due. */
  beforeStart?: boolean
}

export type SlotState = 'done' | 'skipped' | 'carried' | 'missed' | 'today' | 'upcoming' | 'unscheduled' | 'before'

/** The week starting on `weekStart`, every training session in it, in day order. */
export function weekSlots<S extends ScheduleSession>(
  plan: SchedulePlan<S>,
  weekStart: Date,
  workouts: ScheduleWorkout[] = []
): Slot<S>[] {
  const weekOf = dateKey(weekStart)
  const moves = parseWeekMoves(plan.weekMoves)
  const skips = parseWeekSkips(plan.weekMoves)
  const nextWeekOf = dateKey(addDays(weekStart, 7))
  const dayOf = (weekday: number | null | undefined) =>
    isWeekday(weekday) ? addDays(weekStart, weekPosition(weekday, plan.weekStartsOn)) : null
  const ids = new Set(plan.sessions.map((s) => s.id))

  const slots: Slot<S>[] = []
  for (const session of trainingSessions(plan.sessions)) {
    const move = moves.find((m) => m.weekOf === weekOf && m.sessionId === session.id && !m.from)
    const carriedTo = moves.find((m) => m.from === weekOf && m.sessionId === session.id && m.weekOf >= nextWeekOf)
    const skip = skips.find((k) => k.weekOf === weekOf && k.sessionId === session.id)
    const slot: Slot<S> = {
      session,
      weekOf,
      date: dayOf(move ? move.weekday : session.weekday),
      moved: !!move && move.weekday !== session.weekday,
    }
    if (carriedTo) slot.carriedTo = carriedTo.weekOf
    else if (skip) slot.skip = skip
    slots.push(slot)
  }
  for (const m of moves) {
    if (m.weekOf !== weekOf || !m.from || !ids.has(m.sessionId)) continue
    const session = plan.sessions.find((s) => s.id === m.sessionId)
    if (!session || session.kind === 'REST') continue
    slots.push({ session, weekOf, date: dayOf(m.weekday), moved: true, carriedFrom: m.from })
  }
  slots.sort(bySlotOrder)

  // Each finished workout fills one place of its session: the one on its own day if there is
  // one, else the earliest still open, else one that was let go (done after all beats skipped).
  // A session done twice in a week with one place counts once.
  // The week a new week start took effect also counts what was done earlier in the old week,
  // so moving the start later in the week never reopens a session already done.
  const anchor = parseWeekAnchor(plan.weekAnchor)
  const anchorDay = anchor ? dateFromKey(anchor.from) : null
  const reaches = anchor?.to ? anchor.to === dateKey(weekStart) : !!anchorDay && addDays(anchorDay, 7) > weekStart
  const from = anchorDay && anchorDay < weekStart && reaches ? anchorDay.getTime() : weekStart.getTime()
  const to = addDays(weekStart, 7).getTime()
  const inWeek = workouts
    .map((w) => ({ w, t: workoutTime(w) }))
    .filter((x): x is { w: ScheduleWorkout; t: number } => x.t !== null && x.t >= from && x.t < to)
    .sort((a, b) => a.t - b.t)
  for (const { w, t } of inWeek) {
    const day = dateKey(new Date(t))
    const mine = slots.filter((s) => s.session.id === w.sessionId && s.doneAt === undefined && !s.carriedTo)
    const pick =
      mine.find((s) => !s.skip && s.date && dateKey(s.date) === day) ??
      mine.find((s) => !s.skip) ??
      mine.find((s) => s.skip)
    if (pick) pick.doneAt = t
  }
  const began = startDay(plan.activatedAt)
  if (began) for (const s of slots) if (s.date && s.date.getTime() < began.getTime() && !s.carriedFrom) s.beforeStart = true
  return slots
}

function startDay(at: string | Date | null | undefined): Date | null {
  if (!at) return null
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return null
  d.setHours(0, 0, 0, 0)
  return d
}

function bySlotOrder<S extends ScheduleSession>(a: Slot<S>, b: Slot<S>): number {
  const ta = a.date ? a.date.getTime() : Infinity
  const tb = b.date ? b.date.getTime() : Infinity
  if (ta !== tb) return ta - tb
  if (!!a.carriedFrom !== !!b.carriedFrom) return a.carriedFrom ? -1 : 1
  return a.session.dayIndex - b.session.dayIndex
}

/** Where a place stands at `now`. */
export function slotState<S extends ScheduleSession>(slot: Slot<S>, now: Date = new Date()): SlotState {
  if (slot.doneAt !== undefined) return 'done'
  if (slot.beforeStart) return 'before'
  if (slot.carriedTo) return 'carried'
  if (slot.skip) return 'skipped'
  if (!slot.date) return 'unscheduled'
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const t = slot.date.getTime()
  if (t < today.getTime()) return 'missed'
  if (t === today.getTime()) return 'today'
  return 'upcoming'
}

/** This week's places, with workouts counted. */
export function thisWeekSlots<S extends ScheduleSession>(plan: SchedulePlan<S>, workouts: ScheduleWorkout[], now: Date = new Date()): Slot<S>[] {
  return weekSlots(plan, startOfWeek(now, plan.weekStartsOn), workouts)
}

/**
 * The next place to train: today's if it's open, else the next one this week, else a session
 * with no weekday that's still open, else the first one next week. Null with nothing to train.
 */
export function nextUp<S extends ScheduleSession>(plan: SchedulePlan<S>, workouts: ScheduleWorkout[], now: Date = new Date()): Slot<S> | null {
  const start = startOfWeek(now, plan.weekStartsOn)
  const week = weekSlots(plan, start, workouts)
  const ahead = week.filter((s) => {
    const state = slotState(s, now)
    return state === 'today' || state === 'upcoming'
  })
  if (ahead[0]) return ahead[0]
  const loose = week.find((s) => slotState(s, now) === 'unscheduled')
  if (loose) return loose
  const next = weekSlots(plan, addDays(start, 7), workouts).filter((s) => !s.skip && !s.carriedTo && s.date && s.doneAt === undefined)
  return next[0] ?? null
}

/**
 * Sessions whose day has gone by without them, newest first: this week's, and last week's
 * from the last `withinDays` days (so a miss on the last day of the week is still caught).
 * Skipped, carried and done ones are not missed.
 */
export function missedSlots<S extends ScheduleSession>(
  plan: SchedulePlan<S>,
  workouts: ScheduleWorkout[],
  now: Date = new Date(),
  withinDays = 2
): Slot<S>[] {
  if (plan.scheduleMode === 'ROTATION') return []
  const start = startOfWeek(now, plan.weekStartsOn)
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const cutoff = addDays(today, -withinDays).getTime()
  const last = weekSlots(plan, addDays(start, -7), workouts).filter((s) => s.date && s.date.getTime() >= cutoff)
  return [...last, ...weekSlots(plan, start, workouts)]
    .filter((s) => slotState(s, now) === 'missed')
    .sort((a, b) => (b.date as Date).getTime() - (a.date as Date).getTime())
}
