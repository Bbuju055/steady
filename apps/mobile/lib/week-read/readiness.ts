/**
 * Readiness, the rules half. Pure functions over the day-level numbers the phone reads from Apple
 * Health: hours slept, heart rate variability (HRV, ms) and resting heart rate (bpm). Raw samples
 * never leave the phone; only the aggregates below feed a signal, and only its facts are sent to
 * write the line.
 *
 * Conservative by design: no claims until there are 7 days of baseline, and silence when the
 * numbers disagree. Steady observes sleep and heart rate; it only prescribes about the session.
 */

export interface DayValue {
  /** Local date key, YYYY-MM-DD: the night's wake-up day for sleep, the reading's day otherwise. */
  date: string
  value: number
}

export interface HealthDays {
  sleepHours: DayValue[]
  hrvMs: DayValue[]
  restingBpm: DayValue[]
}

export interface Reading {
  today: number
  baseline: number
}

export interface Readiness {
  sleep: Reading | null
  hrv: Reading | null
  resting: Reading | null
}

/**
 * Hours asleep per night, keyed by the local day the night ended. Watch and phone often both
 * record a night, so overlapping intervals are merged before they're added up.
 */
export function sleepByDay(samples: { start: Date; end: Date; asleep: boolean }[]): DayValue[] {
  const spans = samples.filter((s) => s.asleep && s.end > s.start).map((s) => [s.start.getTime(), s.end.getTime()] as [number, number]).sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [a, b] of spans) {
    const last = merged.at(-1)
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else merged.push([a, b])
  }
  const byDay = new Map<string, number>()
  for (const [a, b] of merged) {
    const day = localDay(new Date(b))
    byDay.set(day, (byDay.get(day) ?? 0) + (b - a) / 3_600_000)
  }
  return [...byDay].map(([date, value]) => ({ date, value: Math.round(value * 100) / 100 }))
}

/** The day's mean of a reading, keyed by local day. */
export function meanByDay(samples: { date: Date; value: number }[]): DayValue[] {
  const byDay = new Map<string, number[]>()
  for (const s of samples) {
    if (!Number.isFinite(s.value) || s.value <= 0) continue
    const day = localDay(s.date)
    byDay.set(day, [...(byDay.get(day) ?? []), s.value])
  }
  return [...byDay].map(([date, v]) => ({ date, value: v.reduce((a, b) => a + b, 0) / v.length }))
}

/** Days of history a baseline needs before it says anything. */
export const MIN_BASELINE_DAYS = 7
const BASELINE_DAYS = 28

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

const round = (n: number, step: number) => Math.round(n / step) * step
const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

/** Today's value against the median of the 28 days before it, or null without enough history. */
export function reading(days: DayValue[], today: string): Reading | null {
  const now = days.find((d) => d.date === today)
  if (!now || !Number.isFinite(now.value) || now.value <= 0) return null
  const from = addDays(today, -BASELINE_DAYS)
  const past = days.filter((d) => d.date >= from && d.date < today && Number.isFinite(d.value) && d.value > 0).map((d) => d.value)
  if (past.length < MIN_BASELINE_DAYS) return null
  return { today: now.value, baseline: median(past) }
}

export function readiness(health: HealthDays, today: string): Readiness {
  return { sleep: reading(health.sleepHours, today), hrv: reading(health.hrvMs, today), resting: reading(health.restingBpm, today) }
}

export type Lean = 'low' | 'high' | 'normal'

/** Which way each number leans against its own baseline. Thresholds are deliberately wide. */
export function leans(r: Readiness): { sleep: Lean | null; hrv: Lean | null; resting: Lean | null } {
  const sleep = r.sleep ? (r.sleep.today <= r.sleep.baseline - 1.5 ? 'low' : r.sleep.today >= r.sleep.baseline + 1 ? 'high' : 'normal') : null
  const hrv = r.hrv ? (r.hrv.today <= r.hrv.baseline * 0.85 ? 'low' : r.hrv.today >= r.hrv.baseline * 1.1 ? 'high' : 'normal') : null

  const resting = r.resting ? (r.resting.today >= r.resting.baseline + 5 ? 'low' : r.resting.today <= r.resting.baseline - 3 ? 'high' : 'normal') : null
  return { sleep, hrv, resting }
}

export type ReadinessCall = 'low' | 'short_sleep' | null

/**
 * The call for today:
 * - 'low' when at least two numbers lean low and none leans high (with a watch);
 * - 'short_sleep' when sleep is short and nothing else is known, or nothing contradicts it;
 * - null otherwise, including whenever the numbers disagree.
 */
export function readinessCall(r: Readiness): ReadinessCall {
  const l = leans(r)
  const known = [l.sleep, l.hrv, l.resting].filter((x): x is Lean => x != null)
  if (known.includes('high') && known.includes('low')) return null
  const lows = known.filter((x) => x === 'low').length
  if (lows >= 2) return 'low'
  if (l.sleep === 'low' && l.hrv == null && l.resting == null) return 'short_sleep'
  return null
}

/** The facts a readiness line may use, in friendly units. */
export function readinessFacts(r: Readiness): Record<string, number> {
  const out: Record<string, number> = {}
  if (r.sleep) {
    out.sleepHours = round(r.sleep.today, 0.5)
    out.usualSleepHours = round(r.sleep.baseline, 0.5)
  }
  if (r.hrv) out.hrvPercentOfUsual = Math.round((r.hrv.today / r.hrv.baseline) * 100)
  if (r.resting) {
    out.restingBpm = Math.round(r.resting.today)
    out.usualRestingBpm = Math.round(r.resting.baseline)
  }
  return out
}

/**
 * The one-tap change a 'low' day proposes: drop the last set of each lift, today only. Applied in
 * the workout screen and undone by tapping again; the plan itself never changes.
 */
export interface TodayTweak {
  kind: 'drop_last_set'
  sessionId: string
  day: string
}
