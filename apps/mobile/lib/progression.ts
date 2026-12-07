/**
 * Double progression: what weight to use next time for one exercise, from the sets just done.
 *
 * Shared byte for byte by apps/api/src/services and apps/mobile/lib (a test fails if they drift), so the
 * phone can show the suggestion offline right after the last set.
 *
 * Weights here are in the person's display unit (lb or kg), the same numbers the steppers show.
 */

/** Movement patterns that load the whole body; they move up in bigger jumps than isolation work. */
export const COMPOUND = new Set(['squat', 'hinge', 'lunge', 'push_h', 'push_v', 'pull_h', 'pull_v'])

export type WeightUnit = 'LBS' | 'KG'

/** The plan's own rules, as imported (Plan.progressionRules). Every field is optional. */
export interface ProgressionRules {
  incrementLbCompound?: number | null
  incrementLbIsolation?: number | null
}

export interface Prescription {
  sets: number
  repsMin: number
  repsMax: number
  amrap: boolean
  movementPattern: string | null
}

export interface DoneSet {
  weight: number
  reps: number
}

export interface Suggestion {
  /** increase: every set reached the top of the range. hold: stay until it does. */
  kind: 'increase' | 'hold'
  from: number
  weight: number

  reason: string
}

/** The jump for one exercise: the plan's lb increments, or 2.5 kg / 1 kg (the steppers' steps). */
export function increment(movementPattern: string | null, unit: WeightUnit, rules?: ProgressionRules | null): number {
  const compound = COMPOUND.has(movementPattern ?? '')
  if (unit === 'KG') return compound ? 2.5 : 1
  const fromPlan = compound ? rules?.incrementLbCompound : rules?.incrementLbIsolation
  return typeof fromPlan === 'number' && fromPlan > 0 && fromPlan <= 50 ? fromPlan : compound ? 5 : 2.5
}

const round = (n: number) => Math.round(n * 100) / 100

/**
 * The suggestion for next time, or null when there's nothing to suggest: max-rep sets,
 * bodyweight work, or nothing logged.
 */
export function suggestNext(p: Prescription, done: DoneSet[], unit: WeightUnit, rules?: ProgressionRules | null): Suggestion | null {
  const loaded = done.filter((s) => s.weight > 0)
  if (p.amrap || p.repsMax <= 0 || loaded.length === 0 || loaded.length < done.length) return null

  const from = Math.min(...loaded.map((s) => s.weight))
  const u = unit === 'KG' ? 'kg' : 'lb'
  const reps = done.map((s) => s.reps).join('/')
  const hitTop = done.length >= p.sets && done.every((s) => s.reps >= p.repsMax)
  if (hitTop) {
    return { kind: 'increase', from, weight: round(from + increment(p.movementPattern, unit, rules)), reason: `You hit ${reps} at ${from} ${u}.` }
  }
  return {
    kind: 'hold',
    from,
    weight: from,
    reason: `Stay at ${from} ${u} until you get ${p.repsMax} on all ${p.sets} sets. Today: ${reps}.`,
  }
}

/** The weight every loaded set reached: the lightest one, as suggestNext judges it. 0 for bodyweight. */
export function workingWeight(sets: DoneSet[]): number {
  const loaded = sets.filter((s) => s.weight > 0)
  return loaded.length ? Math.min(...loaded.map((s) => s.weight)) : 0
}

/** Estimated one-rep max (Epley). Only sets of 1 to 12 reps give a usable estimate. */
export function estimate1RM(weight: number, reps: number): number | null {
  if (weight <= 0 || reps < 1 || reps > 12) return null
  return reps === 1 ? weight : Math.round(weight * (1 + reps / 30) * 10) / 10
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Has this lift stopped moving? True when the last 3 or more sessions were all at the same
 * working weight and the first of them was at least `stallWeeks` weeks ago.
 * `sessions` are oldest first: the date it was done and its working weight.
 */
export function stalled(sessions: { date: string; weight: number }[], stallWeeks: number, now: Date): { weeks: number; weight: number } | null {
  const last = sessions.at(-1)
  if (!last || last.weight <= 0) return null
  const same = (w: number) => Math.abs(w - last.weight) < 0.05
  let i = sessions.length - 1
  while (i > 0 && same(sessions[i - 1].weight)) i--
  const run = sessions.length - i
  const weeks = Math.floor((now.getTime() - new Date(sessions[i].date).getTime()) / (7 * DAY))
  return run >= 3 && weeks >= stallWeeks ? { weeks, weight: last.weight } : null
}
