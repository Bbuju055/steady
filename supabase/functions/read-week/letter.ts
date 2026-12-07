// The weekly letter: the rules half. Pure TypeScript with no imports beyond voice.ts, so the Edge
// Function and the app's tests run the same code.
//
// The app sends a summary of the finished week (sessions, lifts, feelings, records, climbs). This
// file checks it, scores the forward calls Steady's daily lines made that week against what was
// logged, and builds the hand-written letter used when the model is unavailable. The model writes
// the letter from these facts; it never decides what happened.

import { BANNED_PHRASES, type FactValue } from './voice.ts'

export interface LetterLift {
  name: string

  weight: number
  sets: number

  inRange: boolean
}

export interface LetterSession {
  day: string
  name: string
  feeling: 'EASY' | 'RIGHT' | 'HARD' | null
  lifts: LetterLift[]
}

export interface WeekSummary {
  weekOf: string
  unit: 'lb' | 'kg'
  planName: string
  planned: number
  done: number
  sessions: LetterSession[]
  records: { lift: string; weight: number; reps: number; day: string }[]
  climbs: { lift: string; from: number; to: number; weeks: number }[]
  lastWeek: { done: number; planned: number } | null
  /** Lifts the person asked Steady to watch, each followed week over week. Absent from app versions without the Watch button. */
  watched?: WatchedLift[]
}

/** One watched lift as the letter sees it. Weights in the person's unit. */
export interface WatchedLift {
  lift: string

  thisWeek: { day: string; weight: number; reps: number; sets: number; inRange: boolean }[]

  before: { weight: number; reps: number } | null

  best: { weight: number; reps: number } | null
}

/** A line Steady showed during the week, as saved by the read-week function. */
export interface ShownLine {
  day: string
  kind: string
  facts: Record<string, FactValue>
  text: string | null
}

export type Outcome = 'held' | 'missed'

export interface ScoredCall {
  day: string
  kind: string

  said: string
  outcome: Outcome

  happened: Record<string, FactValue>
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const NAME_MAX = 80
const str = (v: unknown, max = NAME_MAX) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100_000 ? v : null)
const int = (v: unknown, max = 100) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null)
const day = (v: unknown) => (typeof v === 'string' && DAY_RE.test(v) ? v : null)
const FEELINGS = new Set(['EASY', 'RIGHT', 'HARD'])

/** The summary if it is well formed and small, otherwise null. */
export function readSummary(value: unknown): WeekSummary | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const weekOf = day(v.weekOf)
  const unit = v.unit === 'lb' || v.unit === 'kg' ? (v.unit as 'lb' | 'kg') : null
  const planName = str(v.planName)
  const planned = int(v.planned, 14)
  const done = int(v.done, 21)
  if (!weekOf || !unit || !planName || planned == null || done == null) return null
  if (!Array.isArray(v.sessions) || v.sessions.length > 21) return null
  const sessions: LetterSession[] = []
  for (const s of v.sessions as Record<string, unknown>[]) {
    const d = day(s?.day)
    const name = str(s?.name)
    const feeling = s?.feeling == null ? null : FEELINGS.has(s.feeling as string) ? (s.feeling as LetterSession['feeling']) : undefined
    if (!d || !name || feeling === undefined || !Array.isArray(s.lifts) || s.lifts.length > 20) return null
    const lifts: LetterLift[] = []
    for (const l of s.lifts as Record<string, unknown>[]) {
      const lname = str(l?.name)
      const weight = num(l?.weight)
      const sets = int(l?.sets, 30)
      if (!lname || weight == null || sets == null || typeof l.inRange !== 'boolean') return null
      lifts.push({ name: lname, weight, sets, inRange: l.inRange })
    }
    sessions.push({ day: d, name, feeling, lifts })
  }
  const records: WeekSummary['records'] = []
  for (const r of (Array.isArray(v.records) ? v.records : []).slice(0, 5) as Record<string, unknown>[]) {
    const lift = str(r?.lift), weight = num(r?.weight), reps = int(r?.reps, 200), d = day(r?.day)
    if (!lift || weight == null || reps == null || !d) return null
    records.push({ lift, weight, reps, day: d })
  }
  const climbs: WeekSummary['climbs'] = []
  for (const c of (Array.isArray(v.climbs) ? v.climbs : []).slice(0, 5) as Record<string, unknown>[]) {
    const lift = str(c?.lift), from = num(c?.from), to = num(c?.to), weeks = int(c?.weeks, 52)
    if (!lift || from == null || to == null || weeks == null) return null
    climbs.push({ lift, from, to, weeks })
  }
  let lastWeek: WeekSummary['lastWeek'] = null
  if (v.lastWeek != null) {
    const lw = v.lastWeek as Record<string, unknown>
    const ld = int(lw.done, 21), lp = int(lw.planned, 14)
    if (ld == null || lp == null) return null
    lastWeek = { done: ld, planned: lp }
  }
  const watched: WatchedLift[] = []
  for (const w of (Array.isArray(v.watched) ? v.watched : []).slice(0, 3) as Record<string, unknown>[]) {
    const lift = str(w?.lift)
    if (!lift || !Array.isArray(w.thisWeek) || w.thisWeek.length > 7) return null
    const thisWeek: WatchedLift['thisWeek'] = []
    for (const t of w.thisWeek as Record<string, unknown>[]) {
      const d = day(t?.day), weight = num(t?.weight), reps = int(t?.reps, 200), sets = int(t?.sets, 30)
      if (!d || weight == null || reps == null || sets == null || typeof t.inRange !== 'boolean') return null
      thisWeek.push({ day: d, weight, reps, sets, inRange: t.inRange })
    }
    const pair = (x: unknown): { weight: number; reps: number } | null | undefined => {
      if (x == null) return null
      const o = x as Record<string, unknown>
      const weight = num(o.weight), reps = int(o.reps, 200)
      return weight == null || reps == null ? undefined : { weight, reps }
    }
    const before = pair(w.before), best = pair(w.best)
    if (before === undefined || best === undefined) return null
    watched.push({ lift, thisWeek, before, best })
  }
  // Present (even empty) only from apps that have Watch, so the letter only points at a button that exists.
  const summary: WeekSummary = { weekOf, unit, planName, planned, done, sessions, records, climbs, lastWeek, ...(Array.isArray(v.watched) ? { watched } : {}) }
  return JSON.stringify(summary).length <= 12_000 ? summary : null
}

/** The seven days of the letter's week, as date keys. */
export function weekDays(weekOf: string): string[] {
  const [y, m, d] = weekOf.split('-').map(Number)
  return Array.from({ length: 7 }, (_, i) => {
    const t = new Date(Date.UTC(y, m - 1, d + i))
    return t.toISOString().slice(0, 10)
  })
}

export function weekdayName(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number)
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

function liftOnOrAfter(summary: WeekSummary, lift: string, from: string): { session: LetterSession; lift: LetterLift } | null {
  for (const s of [...summary.sessions].sort((a, b) => a.day.localeCompare(b.day))) {
    if (s.day < from) continue
    const l = s.lifts.find((x) => same(x.name, lift))
    if (l) return { session: s, lift: l }
  }
  return null
}

/**
 * Scores the week's forward calls against the logs. Only lines that made a checkable call count:
 * a weight going up, a hard session moving easier, a stalled lift moving. A call with nothing
 * logged after it is left out, not counted as a miss.
 */
export function scoreCalls(summary: WeekSummary, lines: ShownLine[]): ScoredCall[] {
  const days = new Set(weekDays(summary.weekOf))
  const out: ScoredCall[] = []
  for (const line of [...lines].sort((a, b) => a.day.localeCompare(b.day))) {
    if (!days.has(line.day) || !line.text) continue
    const f = line.facts
    if (line.kind === 'pre_add_weight' && typeof f.lift === 'string' && typeof f.to === 'number') {
      const hit = liftOnOrAfter(summary, f.lift, line.day)
      if (!hit) continue
      const held = hit.lift.weight >= f.to && hit.lift.inRange
      out.push({
        day: line.day, kind: line.kind, said: line.text, outcome: held ? 'held' : 'missed',
        happened: { lift: f.lift, target: f.to, lifted: hit.lift.weight, unit: summary.unit, allSetsInRange: hit.lift.inRange, weekday: weekdayName(hit.session.day) },
      })
    } else if (line.kind === 'pre_stall' && typeof f.lift === 'string' && typeof f.weight === 'number') {
      const hit = liftOnOrAfter(summary, f.lift, line.day)
      if (!hit) continue
      out.push({
        day: line.day, kind: line.kind, said: line.text, outcome: hit.lift.weight > f.weight ? 'held' : 'missed',
        happened: { lift: f.lift, stuckAt: f.weight, lifted: hit.lift.weight, unit: summary.unit, weekday: weekdayName(hit.session.day) },
      })
    } else if (line.kind === 'pre_last_hard' && typeof f.session === 'string') {
      const s = summary.sessions.find((x) => x.day === line.day && same(x.name, f.session as string))
      if (!s || !s.feeling) continue
      out.push({
        day: line.day, kind: line.kind, said: line.text, outcome: s.feeling === 'HARD' ? 'missed' : 'held',
        happened: { session: s.name, feeling: s.feeling.toLowerCase(), weekday: weekdayName(s.day) },
      })
    }
  }
  return out.slice(0, 6)
}

/** Enough happened to write about: two sessions, or one when the plan asks for one. */
export function letterWorthWriting(summary: WeekSummary): boolean {
  return summary.done >= Math.min(2, Math.max(1, summary.planned))
}

/** Every value the letter may cite, flattened, for the number check. */
export function letterFacts(summary: WeekSummary, calls: ScoredCall[]): Record<string, FactValue> {
  const out: Record<string, FactValue> = {}
  let i = 0
  const add = (v: FactValue) => {
    out[`v${i++}`] = v
  }
  add(summary.planned), add(summary.done), add(summary.planName)
  if (summary.lastWeek) add(summary.lastWeek.done), add(summary.lastWeek.planned)
  for (const s of summary.sessions) {
    add(s.name)
    for (const l of s.lifts) add(l.name), add(l.weight), add(l.sets)
  }
  for (const r of summary.records) add(r.lift), add(r.weight), add(r.reps)
  for (const c of summary.climbs) add(c.lift), add(c.from), add(c.to), add(c.weeks), add(Math.round((c.to - c.from) * 100) / 100)
  for (const w of summary.watched ?? []) {
    const pairs = [...w.thisWeek, ...(w.before ? [w.before] : []), ...(w.best ? [w.best] : [])]
    const last = w.thisWeek.at(-1)
    for (const v of [w.lift, w.thisWeek.length, ...w.thisWeek.map((t) => t.sets), ...pairs.flatMap((p) => [p.weight, p.reps])]) add(v)
    if (last && w.before) add(Math.round((last.weight - w.before.weight) * 100) / 100)
  }
  for (const c of calls) for (const v of Object.values(c.happened)) add(v)
  return out
}

export const MAX_LETTER_CHARS = 900
/** The letter can't be answered: it never asks to be told, asked or replied to. */
const CANT_OFFER = ['tell me', 'let me know', 'ask me', 'reply', 'message me', 'get back to me', 'want me to']
/** Room for a sentence or two on each watched lift. */
export const maxLetterChars = (summary: Pick<WeekSummary, 'watched'>) => MAX_LETTER_CHARS + 150 * (summary.watched?.length ?? 0)

/** Why a letter can't be shown, or null. Same spirit as the line check, sized for three paragraphs. */
export function letterProblem(text: string, facts: Record<string, FactValue>, maxChars = MAX_LETTER_CHARS): string | null {
  const letter = text.trim()
  if (!letter) return 'empty'
  if (letter.length > maxChars) return 'too long'
  if (letter.split(/\n\s*\n/).filter((p) => p.trim()).length > 3) return 'more than three paragraphs'
  if (letter.includes('!')) return 'exclamation mark'
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(letter)) return 'emoji'
  if (/^\s*[-*•]\s/m.test(letter) || /^#/m.test(letter)) return 'formatting'
  const lower = letter.toLowerCase()
  for (const phrase of BANNED_PHRASES) {
    if (new RegExp(`(^|[^a-z])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(lower)) return `banned phrase: ${phrase}`
  }
  for (const phrase of CANT_OFFER) {
    if (new RegExp(`(^|[^a-z])${phrase}([^a-z]|$)`, 'i').test(lower)) return `offers what Steady can't do: ${phrase}`
  }
  const known = new Set<string>()
  for (const v of Object.values(facts)) {
    if (typeof v === 'number') known.add(String(v))
    if (typeof v === 'string') for (const m of v.match(/\d+(\.\d+)?/g) ?? []) known.add(m)
  }
  for (const m of letter.match(/\d+(\.\d+)?/g) ?? []) {
    if (!known.has(m) && !known.has(String(Number(m)))) return `number not in the facts: ${m}`
  }
  return null
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** The hand-written letter for when the model can't write one. Plain, true, short. */
export function templateLetter(summary: WeekSummary, calls: ScoredCall[]): string {
  const u = summary.unit
  const first: string[] = []
  first.push(
    summary.done >= summary.planned
      ? `All ${summary.planned} ${plural(summary.planned, 'session', 'sessions')} of ${summary.planName} done this week.`
      : `${summary.done} of ${summary.planned} sessions this week.`,
  )
  const record = summary.records[0]
  const climb = summary.climbs[0]
  if (record) first.push(`${record.lift} hit ${record.weight} ${u} for ${record.reps}, your best yet.`)
  else if (climb) first.push(`${climb.lift} has gone from ${climb.from} to ${climb.to} ${u} in ${climb.weeks} ${plural(climb.weeks, 'week', 'weeks')}.`)

  const second: string[] = []
  for (const c of calls.slice(0, 2)) {
    const h = c.happened
    if (c.kind === 'pre_add_weight') {
      second.push(c.outcome === 'held' ? `${h.lift} went up to ${h.target} ${u} and held.` : `I had ${h.lift} going up to ${h.target} ${u}. It didn't hold yet, so it stays there until it does.`)
    } else if (c.kind === 'pre_stall') {
      second.push(c.outcome === 'held' ? `${h.lift} finally moved past ${h.stuckAt} ${u}.` : `${h.lift} is still at ${h.stuckAt} ${u}. That one needs a different approach.`)
    } else if (c.kind === 'pre_last_hard') {
      second.push(c.outcome === 'held' ? `${h.session} felt ${h.feeling} this time, after a hard one before.` : `${h.session} was hard again. Worth keeping an eye on.`)
    }
  }
  const watching: string[] = []
  for (const w of summary.watched ?? []) {
    const last = w.thisWeek.at(-1)
    if (!last) watching.push(`${w.lift} didn't come up this week, so I'm still watching it.`)
    else if (!w.before) watching.push(`${w.lift}: ${last.weight} ${u} for ${last.reps}, the first numbers I'm watching it from.`)
    else if (last.weight > w.before.weight) watching.push(`${w.lift} moved from ${w.before.weight} to ${last.weight} ${u}.`)
    else if (last.weight < w.before.weight) watching.push(`${w.lift} came in at ${last.weight} ${u}, under ${w.before.weight} the time before.`)
    else watching.push(`${w.lift} held at ${last.weight} ${u}, ${last.reps} reps on the best set against ${w.before.reps} before.`)
  }
  return [first.join(' '), [...watching, ...second].join(' ')].filter(Boolean).join('\n\n')
}
