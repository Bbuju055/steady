/**
 * Edits a person makes to their own plan. Pure functions, no I/O.
 *
 * Shared byte for byte by apps/api/src/services and apps/mobile/lib: the phone uses it
 * for demo mode and to show an edit before the server confirms it. The server runs the
 * same function on the stored plan, then saves the result as a new plan version.
 * plan-edits.test.ts fails if the two copies drift.
 */

import { addDays, assignWeekdays, dateFromKey, dateKey, isWeekday, type ScheduleMode, type WeekChange, type WeekMove, type WeekSkip, type Weekday } from './schedule'

export const NAME_MAX = 80
export const NOTE_MAX = 2000
export const SETS_MAX = 20
export const REPS_MAX = 200
export const REST_MAX_SECONDS = 900
export const WARMUPS_MAX = 4

export type PlanEdit =
  | { type: 'plan.update'; name?: string; goal?: string | null }
  | { type: 'schedule.set'; mode: ScheduleMode; weekStartsOn: Weekday; trainingDays?: Weekday[] }
  | { type: 'session.update'; sessionId: string; name?: string; subtitle?: string | null; note?: string | null }
  /** With `weekOf` (that week's first day, YYYY-MM-DD) the move applies to that week only. */
  | { type: 'session.move'; sessionId: string; weekday: Weekday; weekOf?: string }
  | { type: 'session.reorder'; orderedIds: string[] }
  /**
   * Sets one week's arrangement in full: where sessions sit that week (`from` marks a session
   * carried in from an earlier week) and which are let go. Replaces every move and skip stored
   * for `weekOf`, so the phone sends the whole week as it should end up, and Undo sends the old one.
   */
  | {
      type: 'week.arrange'
      weekOf: string
      moves: { sessionId: string; weekday: Weekday; from?: string }[]
      skips: { sessionId: string; reason?: string }[]
    }
  | {
      type: 'exercise.update'
      sessionExerciseId: string
      customName?: string | null
      sets?: number
      repsMin?: number
      repsMax?: number
      restSeconds?: number
      notes?: string | null
      perSide?: boolean
      amrap?: boolean

      warmupSets?: number
    }
  | {
      type: 'exercise.add'
      sessionId: string
      exerciseId: string
      sets: number
      repsMin: number
      repsMax: number
      restSeconds: number

      customName?: string
      warmupSets?: number
    }
  | { type: 'exercise.remove'; sessionExerciseId: string }
  | { type: 'exercise.reorder'; sessionId: string; orderedIds: string[] }
  | { type: 'exercise.swap'; sessionExerciseId: string; exerciseId: string; customName?: string }

  | { type: 'exercise.superset'; sessionId: string; sessionExerciseIds: string[] }

  | { type: 'exercise.unsuperset'; sessionExerciseId: string }

export interface EditableExercise {
  id: string
  exerciseId: string
  order: number
  sets: number
  repsMin: number
  repsMax: number
  restSeconds: number
  notes: string | null
  customName?: string | null
  perSide?: boolean
  amrap?: boolean
  supersetGroup?: string | null
  warmupSets?: number
}

export interface EditableSession<E extends EditableExercise = EditableExercise> {
  id: string
  name: string
  dayIndex: number
  weekday?: number | null
  kind?: string | null
  subtitle?: string | null
  note?: string | null
  exercises: E[]
}

export interface EditablePlan<S extends EditableSession = EditableSession> {
  name: string
  goal?: string | null
  scheduleMode?: ScheduleMode | null
  weekStartsOn?: number | null
  weekMoves?: WeekChange[] | null
  sessions: S[]
}

const WEEK_CHANGES_KEPT_DAYS = 14
export const SKIP_REASON_MAX = 120

/** Moves and skips from weeks well before `weekOf` no longer matter, so they are dropped. */
function recentChanges(changes: WeekChange[] | null | undefined, weekOf: string): WeekChange[] {
  const keepFrom = dateKey(addDays(dateFromKey(weekOf), -WEEK_CHANGES_KEPT_DAYS))
  return (changes ?? []).filter((m) => typeof m?.weekOf === 'string' && m.weekOf >= keepFrom)
}

const isMove = (m: WeekChange): m is WeekMove => !('skip' in m && m.skip)

export type EditResult<P> = { ok: true; plan: P } | { ok: false; error: string }

export interface EditContext<E> {
  makeId: () => string

  exerciseFields: (exerciseId: string) => Partial<E> | null
}

type SessionOf<P> = P extends EditablePlan<infer S> ? S : never
type ExerciseOf<P> = SessionOf<P> extends EditableSession<infer E> ? E : never

function cleanName(value: string): string | null {
  const name = value.trim().replace(/\s+/g, ' ')
  return name.length > 0 && name.length <= NAME_MAX ? name : null
}

function cleanText(value: string | null): string | null | undefined {
  if (value === null) return null
  const text = value.trim()
  if (text.length > NOTE_MAX) return undefined
  return text.length > 0 ? text : null
}

const isCount = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max

/** Same ids, each exactly once. */
function samePermutation(ids: string[], current: string[]): boolean {
  return ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => current.includes(id))
}

/** Applies edits in order. Any invalid edit rejects the whole batch and leaves the plan unchanged. */
export function applyPlanEdits<P extends EditablePlan>(
  plan: P,
  edits: PlanEdit[],
  ctx: EditContext<ExerciseOf<P>>
): EditResult<P> {
  let next = JSON.parse(JSON.stringify(plan)) as P
  for (const edit of edits) {
    const result = applyOne(next, edit, ctx)
    if (!result.ok) return result
    next = result.plan
  }
  return { ok: true, plan: next }
}

function applyOne<P extends EditablePlan>(plan: P, edit: PlanEdit, ctx: EditContext<ExerciseOf<P>>): EditResult<P> {
  const sessions = plan.sessions as SessionOf<P>[]
  const findSession = (id: string) => sessions.find((s) => s.id === id)
  const findRow = (id: string) => {
    for (const s of sessions) {
      const row = s.exercises.find((e) => e.id === id)
      if (row) return { session: s, row: row as ExerciseOf<P> }
    }
    return null
  }

  switch (edit.type) {
    case 'plan.update': {
      if (edit.name !== undefined) {
        const name = cleanName(edit.name)
        if (!name) return { ok: false, error: `A plan name needs 1 to ${NAME_MAX} characters.` }
        plan.name = name
      }
      if (edit.goal !== undefined) {
        const goal = cleanText(edit.goal)
        if (goal === undefined) return { ok: false, error: 'That goal is too long.' }
        plan.goal = goal
      }
      return { ok: true, plan }
    }

    case 'schedule.set': {
      if (edit.mode !== 'FIXED' && edit.mode !== 'ROTATION') return { ok: false, error: 'Unknown schedule mode.' }
      if (!isWeekday(edit.weekStartsOn)) return { ok: false, error: 'The week must start on a weekday.' }
      const trainingDaysNow = () => sessions.filter((x) => x.kind !== 'REST').map((x) => x.weekday ?? null).join(',')
      const before = trainingDaysNow()
      const startChanged = edit.mode !== (plan.scheduleMode ?? 'FIXED') || edit.weekStartsOn !== (plan.weekStartsOn ?? 0)
      plan.scheduleMode = edit.mode
      plan.weekStartsOn = edit.weekStartsOn
      if (edit.trainingDays) {
        if (!edit.trainingDays.every(isWeekday)) return { ok: false, error: 'Training days must be weekdays.' }
        if (new Set(edit.trainingDays).size === 0) return { ok: false, error: 'Pick at least one training day.' }
        const days = assignWeekdays(sessions, edit.trainingDays, edit.weekStartsOn)
        for (const s of sessions) s.weekday = days.get(s.id) ?? null
      }
      // One-week moves and skips are tied to the old week's start and days. A new week start,
      // new days or a switch to rotation leaves nothing for them to point at, so they are
      // cleared rather than left to land on the wrong days.
      if (startChanged || trainingDaysNow() !== before) plan.weekMoves = []
      return { ok: true, plan }
    }

    case 'session.update': {
      const s = findSession(edit.sessionId)
      if (!s) return { ok: false, error: 'That day is no longer in the plan.' }
      if (edit.name !== undefined) {
        const name = cleanName(edit.name)
        if (!name) return { ok: false, error: `A day name needs 1 to ${NAME_MAX} characters.` }
        s.name = name
      }
      for (const key of ['subtitle', 'note'] as const) {
        const value = edit[key]
        if (value === undefined) continue
        const text = cleanText(value)
        if (text === undefined) return { ok: false, error: `That ${key} is too long.` }
        s[key] = text
      }
      return { ok: true, plan }
    }

    case 'session.move': {
      const s = findSession(edit.sessionId)
      if (!s) return { ok: false, error: 'That day is no longer in the plan.' }
      if (!isWeekday(edit.weekday)) return { ok: false, error: 'Pick a weekday.' }
      const weekOf = edit.weekOf
      if (weekOf !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(weekOf)) return { ok: false, error: 'That week is not a date.' }
        const moves = recentChanges(plan.weekMoves, weekOf)
        const own = (m: WeekChange, x: EditableSession): m is WeekMove => m.weekOf === weekOf && m.sessionId === x.id && isMove(m) && !m.from
        const dayOf = (x: EditableSession) => moves.find((m): m is WeekMove => own(m, x))?.weekday ?? x.weekday ?? null
        const place = (x: EditableSession, day: Weekday) => {
          const i = moves.findIndex((m) => own(m, x))
          if (i >= 0) moves.splice(i, 1)
          if (day !== x.weekday) moves.push({ weekOf, sessionId: x.id, weekday: day })
        }
        const from = dayOf(s)
        const occupant = sessions.find((x) => x.id !== s.id && dayOf(x) === edit.weekday)
        place(s, edit.weekday)
        if (occupant && isWeekday(from)) place(occupant, from)
        plan.weekMoves = moves
        return { ok: true, plan }
      }
      const occupant = sessions.find((x) => x.id !== s.id && x.weekday === edit.weekday)
      if (occupant) occupant.weekday = s.weekday ?? null
      s.weekday = edit.weekday
      return { ok: true, plan }
    }

    case 'week.arrange': {
      const weekOf = edit.weekOf
      if (!/^\d{4}-\d{2}-\d{2}$/.test(weekOf) || dateKey(dateFromKey(weekOf)) !== weekOf) return { ok: false, error: 'That week is not a date.' }
      if (!Array.isArray(edit.moves) || !Array.isArray(edit.skips)) return { ok: false, error: 'Send the week’s moves and skips.' }
      if (edit.moves.length > 14 || edit.skips.length > 14) return { ok: false, error: 'That is more changes than a week has days.' }
      const next: WeekChange[] = []
      for (const m of edit.moves) {
        const x = findSession(m.sessionId)
        if (!x) return { ok: false, error: 'That day is no longer in the plan.' }
        if (!isWeekday(m.weekday)) return { ok: false, error: 'Pick a weekday.' }
        if (m.from !== undefined) {
          if (x.kind === 'REST') return { ok: false, error: 'A rest day can’t be carried over.' }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(m.from) || m.from >= weekOf) return { ok: false, error: 'A session can only be carried into a later week.' }
          if (next.some((n) => isMove(n) && n.sessionId === x.id && n.from === m.from)) return { ok: false, error: 'That session is already carried into this week.' }
          next.push({ weekOf, sessionId: x.id, weekday: m.weekday, from: m.from })
        } else {
          if (next.some((n) => isMove(n) && n.sessionId === x.id && !n.from)) return { ok: false, error: 'A session can sit on one day a week.' }
          if (m.weekday !== x.weekday) next.push({ weekOf, sessionId: x.id, weekday: m.weekday })
        }
      }
      for (const k of edit.skips) {
        const x = findSession(k.sessionId)
        if (!x) return { ok: false, error: 'That day is no longer in the plan.' }
        if (next.some((n) => !isMove(n) && n.sessionId === x.id)) continue
        const skip: WeekSkip = { weekOf, sessionId: x.id, skip: true }
        const reason = typeof k.reason === 'string' ? k.reason.trim() : ''
        if (reason.length > SKIP_REASON_MAX) return { ok: false, error: `Keep the reason under ${SKIP_REASON_MAX} characters.` }
        if (reason) skip.reason = reason
        next.push(skip)
      }
      plan.weekMoves = [...recentChanges(plan.weekMoves, weekOf).filter((m) => m.weekOf !== weekOf), ...next]
      return { ok: true, plan }
    }

    case 'session.reorder': {
      if (!samePermutation(edit.orderedIds, sessions.map((s) => s.id)))
        return { ok: false, error: 'The new order must list every day once.' }
      for (const s of sessions) s.dayIndex = edit.orderedIds.indexOf(s.id)
      sessions.sort((a, b) => a.dayIndex - b.dayIndex)
      return { ok: true, plan }
    }

    case 'exercise.update': {
      const found = findRow(edit.sessionExerciseId)
      if (!found) return { ok: false, error: 'That exercise is no longer in the plan.' }
      const row = found.row
      if (edit.customName !== undefined) {
        if (edit.customName === null || edit.customName.trim() === '') row.customName = null
        else {
          const name = cleanName(edit.customName)
          if (!name) return { ok: false, error: `An exercise name needs 1 to ${NAME_MAX} characters.` }
          row.customName = name
        }
      }
      if (edit.sets !== undefined) {
        if (!isCount(edit.sets, 1, SETS_MAX)) return { ok: false, error: `Sets must be 1 to ${SETS_MAX}.` }
        row.sets = edit.sets
      }
      const amrap = edit.amrap ?? row.amrap ?? false
      const repsMin = edit.repsMin ?? row.repsMin
      const repsMax = edit.repsMax ?? row.repsMax
      if (edit.repsMin !== undefined || edit.repsMax !== undefined || edit.amrap !== undefined) {
        const minOk = isCount(repsMin, amrap ? 0 : 1, REPS_MAX)
        const maxOk = isCount(repsMax, 0, REPS_MAX) && (amrap ? true : repsMax >= repsMin)
        if (!minOk || !maxOk) return { ok: false, error: `Reps must be 1 to ${REPS_MAX}, low to high.` }
        row.repsMin = repsMin
        row.repsMax = repsMax
        row.amrap = amrap
      }
      if (edit.restSeconds !== undefined) {
        if (!isCount(edit.restSeconds, 0, REST_MAX_SECONDS))
          return { ok: false, error: `Rest must be 0 to ${REST_MAX_SECONDS / 60} minutes.` }
        row.restSeconds = edit.restSeconds
      }
      if (edit.notes !== undefined) {
        const notes = cleanText(edit.notes)
        if (notes === undefined) return { ok: false, error: 'That note is too long.' }
        row.notes = notes
      }
      if (edit.perSide !== undefined) row.perSide = edit.perSide
      if (edit.warmupSets !== undefined) {
        if (!isCount(edit.warmupSets, 0, WARMUPS_MAX)) return { ok: false, error: `Warm-ups must be 0 to ${WARMUPS_MAX}.` }
        row.warmupSets = edit.warmupSets
      }
      return { ok: true, plan }
    }

    case 'exercise.add': {
      const s = findSession(edit.sessionId)
      if (!s) return { ok: false, error: 'That day is no longer in the plan.' }
      if (!isCount(edit.sets, 1, SETS_MAX)) return { ok: false, error: `Sets must be 1 to ${SETS_MAX}.` }
      if (!isCount(edit.repsMin, 1, REPS_MAX) || !isCount(edit.repsMax, 1, REPS_MAX) || edit.repsMax < edit.repsMin)
        return { ok: false, error: `Reps must be 1 to ${REPS_MAX}, low to high.` }
      if (!isCount(edit.restSeconds, 0, REST_MAX_SECONDS))
        return { ok: false, error: `Rest must be 0 to ${REST_MAX_SECONDS / 60} minutes.` }
      if (edit.warmupSets !== undefined && !isCount(edit.warmupSets, 0, WARMUPS_MAX))
        return { ok: false, error: `Warm-ups must be 0 to ${WARMUPS_MAX}.` }
      const addName = edit.customName === undefined ? null : cleanName(edit.customName)
      if (edit.customName !== undefined && !addName) return { ok: false, error: `An exercise name needs 1 to ${NAME_MAX} characters.` }
      const fields = ctx.exerciseFields(edit.exerciseId)
      if (!fields) return { ok: false, error: "That exercise isn't in the library." }
      const row = {
        ...fields,
        id: ctx.makeId(),
        exerciseId: edit.exerciseId,
        order: s.exercises.length,
        sets: edit.sets,
        repsMin: edit.repsMin,
        repsMax: edit.repsMax,
        restSeconds: edit.restSeconds,
        notes: null,
        customName: addName,
        perSide: false,
        amrap: false,
        warmupSets: edit.warmupSets ?? 0,
      } as ExerciseOf<P>
      s.exercises.push(row)
      return { ok: true, plan }
    }

    case 'exercise.remove': {
      const found = findRow(edit.sessionExerciseId)
      if (!found) return { ok: false, error: 'That exercise is no longer in the plan.' }
      const s = found.session
      s.exercises = s.exercises.filter((e) => e.id !== edit.sessionExerciseId)
      s.exercises.forEach((e, i) => (e.order = i))
      return { ok: true, plan }
    }

    case 'exercise.reorder': {
      const s = findSession(edit.sessionId)
      if (!s) return { ok: false, error: 'That day is no longer in the plan.' }
      if (!samePermutation(edit.orderedIds, s.exercises.map((e) => e.id)))
        return { ok: false, error: 'The new order must list every exercise once.' }
      s.exercises.sort((a, b) => edit.orderedIds.indexOf(a.id) - edit.orderedIds.indexOf(b.id))
      s.exercises.forEach((e, i) => (e.order = i))
      return { ok: true, plan }
    }

    case 'exercise.swap': {
      const found = findRow(edit.sessionExerciseId)
      if (!found) return { ok: false, error: 'That exercise is no longer in the plan.' }
      const swapName = edit.customName === undefined ? null : cleanName(edit.customName)
      if (edit.customName !== undefined && !swapName) return { ok: false, error: `An exercise name needs 1 to ${NAME_MAX} characters.` }
      const fields = ctx.exerciseFields(edit.exerciseId)
      if (!fields) return { ok: false, error: "That exercise isn't in the library." }
      Object.assign(found.row, fields, { exerciseId: edit.exerciseId, customName: swapName })
      return { ok: true, plan }
    }

    case 'exercise.superset': {
      const s = findSession(edit.sessionId)
      if (!s) return { ok: false, error: 'That day is no longer in the plan.' }
      const ids = [...new Set(edit.sessionExerciseIds)]
      if (ids.length < 2) return { ok: false, error: 'A superset needs at least two exercises.' }
      if (!ids.every((id) => s.exercises.some((e) => e.id === id))) return { ok: false, error: 'Those exercises are not all in this session.' }
      const used = new Set(s.exercises.map((e) => e.supersetGroup).filter(Boolean))
      let n = 1
      while (used.has(`S${n}`)) n++
      for (const e of s.exercises) if (ids.includes(e.id)) e.supersetGroup = `S${n}`
      dissolveSingles(s.exercises)
      return { ok: true, plan }
    }

    case 'exercise.unsuperset': {
      const found = findRow(edit.sessionExerciseId)
      if (!found) return { ok: false, error: 'That exercise is no longer in the plan.' }
      found.row.supersetGroup = null
      dissolveSingles(found.session.exercises)
      return { ok: true, plan }
    }

    default: {
      const unknown: never = edit
      return { ok: false, error: `Unknown edit: ${JSON.stringify(unknown)}` }
    }
  }
}

/** A superset with only one exercise left is no superset. */
function dissolveSingles(rows: EditableExercise[]) {
  const count = new Map<string, number>()
  for (const r of rows) if (r.supersetGroup) count.set(r.supersetGroup, (count.get(r.supersetGroup) ?? 0) + 1)
  for (const r of rows) if (r.supersetGroup && (count.get(r.supersetGroup) ?? 0) < 2) r.supersetGroup = null
}
