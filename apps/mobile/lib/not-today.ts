import type { PlanEdit } from './plan-edits'
import {
  addDays,
  dateFromKey,
  dateKey,
  parseWeekMoves,
  parseWeekSkips,
  slotState,
  startOfWeek,
  weekdayOf,
  weekSlots,
  type SchedulePlan,
  type ScheduleSession,
  type ScheduleWorkout,
  type Slot,
  type WeekChange,
  type WeekMove,
  type WeekSkip,
} from './schedule'
import { BUSY_HOURS, OPEN_HOURS } from './week-read/lookahead'

/**
 * "Not today": the rules behind moving or letting go of one session this week. Pure functions.
 *
 * Moving a session onto a day that already has one never swaps silently: the session that was
 * there slides to the next rest day (skipping days the calendar says are packed), carrying into
 * next week if the week runs out. Every option says exactly what moves before anything is saved,
 * and comes with the edits to save it and the edits to undo it.
 */

const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

export interface PlannerSession extends ScheduleSession {
  name: string
  exercises?: { sets: number; exercise?: { muscleGroups?: string[] } | null }[]
}

export interface PlannerPlan<S extends PlannerSession> extends SchedulePlan<S> {
  sessions: S[]
}

/** Booked waking hours per local day (YYYY-MM-DD), from the calendar look-ahead. */
export type BusyDays = Record<string, number> | undefined

export interface Change {
  name: string
  sessionId: string

  from: Date | null
  to: Date
}

export type OptionKind = 'slide' | 'restDay' | 'swap' | 'day' | 'skip'

export interface Option {
  kind: OptionKind

  label: string

  detail: string

  to: Date | null
  changes: Change[]

  warnings: string[]

  note: string | null
  edits: PlanEdit[]
  undo: PlanEdit[]

  done: string
}

const midnight = (d: Date) => {
  const out = new Date(d)
  out.setHours(0, 0, 0, 0)
  return out
}
const sameDay = (a: Date | null, b: Date | null) => !!a && !!b && dateKey(a) === dateKey(b)

/** "today", "tomorrow", "Friday", or "next Saturday" for a day in a later week. */
export function dayWord(day: Date, now: Date, weekStartsOn: number | null | undefined): string {
  const today = midnight(now)
  const diff = Math.round((midnight(day).getTime() - today.getTime()) / 86_400_000)
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff === -1) return 'yesterday'
  const name = WEEKDAY_LONG[weekdayOf(day)]
  const thisWeek = startOfWeek(now, weekStartsOn).getTime()
  const dayWeek = startOfWeek(day, weekStartsOn).getTime()
  if (dayWeek > thisWeek && diff >= 7) return `next ${name}`
  if (dayWeek < thisWeek) return `last ${name}`
  return name
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** A short name for a session in one line: "Legs — Unilateral & Accessory" becomes "Legs". */
export function shortName(name: string): string {
  const cleaned = name.replace(/^day\s*\d+\s*[:—-]?\s*/i, '').trim()
  const head = cleaned.split(/\s+[—–-]\s+|\s*\(/)[0].trim()
  return head || cleaned || name
}

type Entries = WeekChange[]

function readEntries(plan: SchedulePlan<ScheduleSession>): Entries {
  return [...parseWeekMoves(plan.weekMoves), ...parseWeekSkips(plan.weekMoves)]
}

const isSkip = (e: WeekChange): e is WeekSkip => 'skip' in e && e.skip === true
const asMove = (e: WeekChange): WeekMove | null => (isSkip(e) ? null : e)

function withEntries<S extends ScheduleSession, P extends SchedulePlan<S>>(plan: P, entries: Entries): P {
  return { ...plan, weekMoves: entries }
}

function lift<S extends ScheduleSession>(entries: Entries, slot: Slot<S>): Entries {
  const id = slot.session.id
  if (slot.carriedFrom) return entries.filter((e) => !(asMove(e)?.from === slot.carriedFrom && e.weekOf === slot.weekOf && e.sessionId === id))
  return entries.filter((e) => !(e.weekOf === slot.weekOf && e.sessionId === id && (isSkip(e) || !asMove(e)?.from)))
}

function drop<S extends ScheduleSession>(entries: Entries, slot: Slot<S>, day: Date, weekStartsOn: number | null | undefined): Entries {
  const weekOf = dateKey(startOfWeek(day, weekStartsOn))
  const weekday = weekdayOf(day)
  const id = slot.session.id
  if (weekOf === slot.weekOf) {
    if (slot.carriedFrom) return [...entries, { weekOf, sessionId: id, weekday, from: slot.carriedFrom }]
    return weekday === slot.session.weekday ? entries : [...entries, { weekOf, sessionId: id, weekday }]
  }
  return [...entries, { weekOf, sessionId: id, weekday, from: slot.carriedFrom ?? slot.weekOf }]
}

function moveTo<S extends ScheduleSession>(entries: Entries, slot: Slot<S>, day: Date, weekStartsOn: number | null | undefined): Entries {
  return drop(lift(entries, slot), slot, day, weekStartsOn)
}

function arrangeEdit(entries: Entries, weekOf: string): PlanEdit {
  const mine = entries.filter((e) => e.weekOf === weekOf)
  return {
    type: 'week.arrange',
    weekOf,
    moves: mine.flatMap((e) => {
      const m = asMove(e)
      return m ? [{ sessionId: m.sessionId, weekday: m.weekday, ...(m.from ? { from: m.from } : {}) }] : []
    }),
    skips: mine.filter(isSkip).map((k) => ({ sessionId: k.sessionId, ...(k.reason ? { reason: k.reason } : {}) })),
  }
}

const sig = (entries: Entries, weekOf: string) =>
  JSON.stringify(
    entries
      .filter((e) => e.weekOf === weekOf)
      .map((e) => [e.sessionId, asMove(e)?.weekday ?? 'skip', asMove(e)?.from ?? '', isSkip(e) ? (e.reason ?? '') : ''])
      .sort()
  )

function editsBetween(before: Entries, after: Entries): { edits: PlanEdit[]; undo: PlanEdit[] } {
  const weeks = [...new Set([...before, ...after].map((e) => e.weekOf))].filter((w) => sig(before, w) !== sig(after, w)).sort()
  return { edits: weeks.map((w) => arrangeEdit(after, w)), undo: weeks.map((w) => arrangeEdit(before, w)) }
}

const live = <S extends ScheduleSession>(s: Slot<S>) => s.doneAt === undefined && !s.skip && !s.carriedTo

function slotsAround<S extends ScheduleSession>(plan: SchedulePlan<S>, workouts: ScheduleWorkout[], from: Date, weeks: number): Slot<S>[] {
  const start = startOfWeek(from, plan.weekStartsOn)
  return Array.from({ length: weeks }, (_, i) => weekSlots(plan, addDays(start, i * 7), workouts)).flat()
}

function trainingDays<S extends ScheduleSession>(plan: SchedulePlan<S>, workouts: ScheduleWorkout[], from: Date, weeks: number): Set<string> {
  return new Set(
    slotsAround(plan, workouts, from, weeks)
      .filter((s) => s.date && !s.skip && !s.carriedTo)
      .map((s) => dateKey(s.date as Date))
  )
}

function occupants<S extends ScheduleSession>(plan: SchedulePlan<S>, workouts: ScheduleWorkout[], day: Date, except?: Slot<S>): Slot<S>[] {
  return weekSlots(plan, startOfWeek(day, plan.weekStartsOn), workouts).filter(
    (s) => live(s) && sameDay(s.date, day) && !(except && s.session.id === except.session.id && s.carriedFrom === except.carriedFrom)
  )
}

const packed = (busy: BusyDays, day: Date) => (busy?.[dateKey(day)] ?? 0) >= BUSY_HOURS
const open = (busy: BusyDays, day: Date) => busy?.[dateKey(day)] !== undefined && (busy[dateKey(day)] ?? 0) <= OPEN_HOURS

/** The first rest day after `after`, within a week, that the calendar doesn't rule out. */
function nextRestDay<S extends ScheduleSession>(
  plan: SchedulePlan<S>,
  workouts: ScheduleWorkout[],
  after: Date,
  busy: BusyDays,
  avoid: Set<string> = new Set()
): Date | null {
  const days = trainingDays(plan, workouts, after, 3)
  for (let i = 1; i <= 7; i++) {
    const day = addDays(midnight(after), i)
    if (days.has(dateKey(day)) || avoid.has(dateKey(day)) || packed(busy, day)) continue
    return day
  }
  return null
}

const GROUPS: Record<string, string[]> = {
  legs: ['quads', 'quadriceps', 'hamstrings', 'glutes', 'legs', 'adductors'],
  chest: ['chest', 'upper chest', 'pecs'],
  back: ['lats', 'upper back', 'back', 'traps', 'middle back'],
}
const GROUP_WORDS: Record<string, string> = { legs: 'Legs', chest: 'Chest', back: 'Back' }

/** The big muscle groups a session leans on: a group with at least a third of its sets. */
export function focusGroups(session: PlannerSession): Set<string> {
  const exercises = session.exercises ?? []
  const total = exercises.reduce((n, e) => n + Math.max(1, e.sets), 0)
  const out = new Set<string>()
  if (total === 0) return out
  for (const [group, words] of Object.entries(GROUPS)) {
    const sets = exercises
      .filter((e) => (e.exercise?.muscleGroups ?? []).slice(0, 2).some((m) => words.includes(m.toLowerCase())))
      .reduce((n, e) => n + Math.max(1, e.sets), 0)
    if (sets / total >= 1 / 3) out.add(group)
  }
  return out
}

function warningsFor<S extends PlannerSession>(
  plan: PlannerPlan<S>,
  workouts: ScheduleWorkout[],
  changed: Date[],
  now: Date
): string[] {
  const out: string[] = []
  const from = addDays(startOfWeek(now, plan.weekStartsOn), -7)
  const slots = slotsAround(plan, workouts, from, 4).filter((s) => s.date && !s.skip && !s.carriedTo)
  const byDay = new Map<string, Slot<S>[]>()
  for (const s of slots) byDay.set(dateKey(s.date as Date), [...(byDay.get(dateKey(s.date as Date)) ?? []), s])

  for (const day of changed) {
    let start = midnight(day)
    let end = midnight(day)
    if (!byDay.has(dateKey(day))) continue
    while (byDay.has(dateKey(addDays(start, -1)))) start = addDays(start, -1)
    while (byDay.has(dateKey(addDays(end, 1)))) end = addDays(end, 1)
    const run = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1
    if (run >= 5) {
      const line = `That makes ${run} training days in a row, ${WEEKDAY_LONG[weekdayOf(start)].slice(0, 3)} to ${WEEKDAY_LONG[weekdayOf(end)].slice(0, 3)}. Fine for most people, worth knowing.`
      if (!out.includes(line)) out.push(line)
    }
  }

  const seen = new Set<string>()
  for (const day of changed) {
    for (const [a, b] of [
      [addDays(day, -1), midnight(day)],
      [midnight(day), addDays(day, 1)],
    ]) {
      const key = `${dateKey(a)}|${dateKey(b)}`
      if (seen.has(key)) continue
      seen.add(key)
      const first = byDay.get(dateKey(a)) ?? []
      const second = byDay.get(dateKey(b)) ?? []
      for (const x of first) {
        for (const y of second) {
          const shared = [...focusGroups(x.session)].filter((g) => focusGroups(y.session).has(g))
          if (shared.length) {
            out.push(`${GROUP_WORDS[shared[0]]} two days running: ${shortName(x.session.name)} ${WEEKDAY_LONG[weekdayOf(a)]}, ${shortName(y.session.name)} ${WEEKDAY_LONG[weekdayOf(b)]}.`)
          }
        }
      }
    }
  }
  return out
}

function changesBetween<S extends PlannerSession>(before: PlannerPlan<S>, after: PlannerPlan<S>, workouts: ScheduleWorkout[], now: Date): Change[] {
  const key = (s: Slot<S>) => `${s.session.id}|${s.carriedFrom ?? s.weekOf}`
  const from = addDays(startOfWeek(now, before.weekStartsOn), -7)
  const was = new Map(slotsAround(before, workouts, from, 4).filter(live).map((s) => [key(s), s]))
  const out: Change[] = []
  for (const s of slotsAround(after, workouts, from, 4).filter(live)) {
    const old = was.get(key(s))
    if (!s.date || (old && sameDay(old.date, s.date))) continue
    out.push({ name: s.session.name, sessionId: s.session.id, from: old?.date ?? null, to: s.date })
  }
  return out.sort((a, b) => a.to.getTime() - b.to.getTime())
}

interface Ctx<S extends PlannerSession> {
  plan: PlannerPlan<S>
  workouts: ScheduleWorkout[]
  now: Date
  busy: BusyDays
}

function finish<S extends PlannerSession>(
  ctx: Ctx<S>,
  kind: OptionKind,
  label: string,
  slot: Slot<S>,
  to: Date | null,
  after: Entries,
  describe: (changes: Change[]) => { detail: string; done: string }
): Option {
  const before = readEntries(ctx.plan)
  const next = withEntries<S, PlannerPlan<S>>(ctx.plan, after)
  const changes = changesBetween(ctx.plan, next, ctx.workouts, ctx.now)
  const { edits, undo } = editsBetween(before, after)
  const { detail, done } = describe(changes)
  return {
    kind,
    label,
    detail,
    to,
    changes,
    warnings: to ? warningsFor(next, ctx.workouts, changes.map((c) => c.to), ctx.now) : [],
    note: to && open(ctx.busy, to) ? 'Your calendar looks open.' : null,
    edits,
    undo,
    done,
  }
}

/** Moves `slot` to `day`. Whatever was on that day slides to the next rest day. Null when it can't. */
export function moveOption<S extends PlannerSession>(
  ctx: Ctx<S>,
  slot: Slot<S>,
  day: Date,
  kind: OptionKind = 'day',
  label?: string
): Option | null {
  const { plan, workouts, now, busy } = ctx
  const target = midnight(day)
  if (target.getTime() < midnight(now).getTime()) return null
  if (sameDay(slot.date, target)) return null
  // A session carries one week on at most, so nothing drifts away for good.
  const limit = addDays(dateFromKey(slot.carriedFrom ?? slot.weekOf), 14)
  if (target.getTime() >= limit.getTime()) return null

  let entries = moveTo(readEntries(plan), slot, target, plan.weekStartsOn)
  const placed = withEntries<S, PlannerPlan<S>>(plan, entries)

  const targetWeek = dateKey(startOfWeek(target, plan.weekStartsOn))
  const movedFrom = slot.carriedFrom ?? (targetWeek !== slot.weekOf ? slot.weekOf : undefined)
  for (const other of occupants(placed, workouts, target).filter((o) => !(o.session.id === slot.session.id && o.carriedFrom === movedFrom))) {
    const rest = nextRestDay(withEntries<S, PlannerPlan<S>>(plan, entries), workouts, target, busy)
    if (!rest) return null
    entries = moveTo(entries, other, rest, plan.weekStartsOn)
  }
  const word = (d: Date) => dayWord(d, now, plan.weekStartsOn)
  const name = shortName(slot.session.name)
  return finish(ctx, kind, label ?? `Move to ${cap(word(target))}`, slot, target, entries, (changes) => {
    const others = changes.filter((c) => c.sessionId !== slot.session.id)
    const detail = others.length
      ? others.map((c) => `${shortName(c.name)} slides to ${word(c.to)}`).join('. ') +
        (others.length === 1 && isRestBefore(plan, others[0]) ? ', your rest day.' : '.')
      : 'Nothing else moves.'
    const done = [`${name} is ${word(target)}`, ...others.map((c) => `${shortName(c.name)} is ${word(c.to)}`)].join(', ') + '.'
    return { detail: cap(detail), done: cap(done) }
  })
}

function isRestBefore<S extends PlannerSession>(plan: PlannerPlan<S>, change: Change): boolean {
  return !weekSlots(plan, startOfWeek(change.to, plan.weekStartsOn)).some((s) => sameDay(s.date, change.to))
}

/** Swaps `slot` with what sits on `day`: each takes the other's day. */
export function swapOption<S extends PlannerSession>(ctx: Ctx<S>, slot: Slot<S>, day: Date): Option | null {
  const { plan, workouts, now } = ctx
  if (!slot.date || midnight(slot.date).getTime() < midnight(now).getTime()) return null
  const other = occupants(plan, workouts, day, slot)[0]
  if (!other || !other.date) return null
  let entries = moveTo(readEntries(plan), slot, day, plan.weekStartsOn)
  entries = moveTo(entries, other, slot.date, plan.weekStartsOn)
  const word = (d: Date) => dayWord(d, now, plan.weekStartsOn)
  const a = shortName(slot.session.name)
  const b = shortName(other.session.name)
  return finish(ctx, 'swap', `Swap with ${b}`, slot, day, entries, () => ({
    detail: `${b} ${word(slot.date as Date)}, ${a} ${word(day)}.`,
    done: `${cap(b)} is ${word(slot.date as Date)}, ${a} is ${word(day)}.`,
  }))
}

/** Lets a session go this week, with an optional reason. */
export function skipOption<S extends PlannerSession>(ctx: Ctx<S>, slot: Slot<S>, reason?: string): Option {
  const before = readEntries(ctx.plan)
  const why = reason?.trim()
  const after: Entries = [...lift(before, slot)]
  if (slot.carriedFrom) {
    after.push({ weekOf: slot.carriedFrom, sessionId: slot.session.id, skip: true, ...(why ? { reason: why } : {}) })
  } else {
    after.push({ weekOf: slot.weekOf, sessionId: slot.session.id, skip: true, ...(why ? { reason: why } : {}) })
  }
  const name = shortName(slot.session.name)
  return finish(ctx, 'skip', 'Skip it this week', slot, null, after, () => ({
    detail: 'No catching up, no guilt. It’s back next week.',
    done: `${cap(name)} skipped this week.`,
  }))
}

/**
 * The choices for "Not today" on a session that's today (or later this week): do it tomorrow
 * with whatever was there sliding to the next rest day, move it straight to the next rest day,
 * swap with tomorrow's session, or skip it. Best first. Picking any other day uses moveOption.
 */
export function notTodayOptions<S extends PlannerSession>(
  plan: PlannerPlan<S>,
  workouts: ScheduleWorkout[],
  slot: Slot<S>,
  now: Date = new Date(),
  busy?: BusyDays
): Option[] {
  const ctx: Ctx<S> = { plan, workouts, now, busy }
  const out: Option[] = []
  const base = slot.date && slot.date.getTime() > midnight(now).getTime() ? midnight(slot.date) : midnight(now)

  // The next day the calendar doesn't rule out.
  let soon: Date | null = null
  for (let i = 1; i <= 3; i++) {
    const day = addDays(base, i)
    if (!packed(busy, day)) {
      soon = day
      break
    }
  }
  const restDay = nextRestDay(plan, workouts, base, busy, slot.date ? new Set([dateKey(slot.date)]) : undefined)

  if (soon) {
    const word = dayWord(soon, now, plan.weekStartsOn)
    const slide = moveOption(ctx, slot, soon, 'slide', `Do it ${word}`)
    if (slide) out.push(slide)
    const swap = swapOption(ctx, slot, soon)
    if (swap) out.push(swap)
  }
  if (restDay && !(soon && sameDay(restDay, soon))) {
    const direct = moveOption(ctx, slot, restDay, 'restDay', `Move to ${cap(dayWord(restDay, now, plan.weekStartsOn))}`)
    if (direct) out.splice(Math.min(1, out.length), 0, direct)
  }
  out.push(skipOption(ctx, slot))
  return out
}

/** The days "Pick another day" offers: tomorrow (or today, for a missed one) and the week after. */
export function pickableDays(now: Date = new Date(), includeToday = false): Date[] {
  const today = midnight(now)
  return Array.from({ length: includeToday ? 8 : 7 }, (_, i) => addDays(today, includeToday ? i : i + 1))
}

/** What a day holds, for the day list: session names still to do, and how busy the calendar is. */
export function dayContents<S extends PlannerSession>(plan: PlannerPlan<S>, workouts: ScheduleWorkout[], day: Date): Slot<S>[] {
  return occupants(plan, workouts, day)
}

/**
 * For a missed session: the best day to fit it in, from today on. A rest day the calendar
 * leaves open first (today counts), then any rest day. Null if there's no room this week or next.
 */
export function catchUpOption<S extends PlannerSession>(
  plan: PlannerPlan<S>,
  workouts: ScheduleWorkout[],
  slot: Slot<S>,
  now: Date = new Date(),
  busy?: BusyDays
): Option | null {
  const ctx: Ctx<S> = { plan, workouts, now, busy }
  const yesterday = addDays(midnight(now), -1)
  const days = trainingDays(plan, workouts, yesterday, 3)
  const candidates: Date[] = []
  for (let i = 0; i <= 6; i++) {
    const day = addDays(midnight(now), i)
    if (!days.has(dateKey(day)) && !packed(busy, day)) candidates.push(day)
  }
  // Soonest free day that raises no flag (same muscles two days running, a long streak),
  // preferring one the calendar shows open; a flagged day only when nothing else fits.
  const options = candidates.flatMap((d) => {
    const o = moveOption(ctx, slot, d, 'restDay', `Do it ${dayWord(d, now, plan.weekStartsOn)}`)
    return o ? [{ o, open: open(busy, d) }] : []
  })
  const clean = options.filter((x) => !x.o.warnings.length)
  return (clean.find((x) => x.open) ?? clean[0] ?? options.find((x) => x.open) ?? options[0])?.o ?? null
}

/** Missed session places worth offering a fix for: still missed, newest first. */
export function isMissed<S extends ScheduleSession>(slot: Slot<S>, now: Date): boolean {
  return slotState(slot, now) === 'missed'
}
