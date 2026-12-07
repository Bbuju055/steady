import type { HistoryEntry } from './api'
import { estimate1RM, workingWeight } from './progression'
import { fromKg } from './units'

/** One past session of a lift, in the person's unit. */
export interface LiftSession {
  workoutId: string
  date: string

  weight: number
  sets: { weight: number; reps: number }[]

  best: { weight: number; reps: number; e1rm: number | null }
}

export function liftSessions(entries: HistoryEntry[], kg: boolean): LiftSession[] {
  return entries.map((h) => {
    const sets = h.sets.map((s) => ({ weight: fromKg(s.weightKg, kg), reps: s.reps }))
    const scored = sets.map((s) => ({ ...s, e1rm: estimate1RM(s.weight, s.reps) }))
    const best = scored.reduce((a, b) => ((b.e1rm ?? -1) > (a.e1rm ?? -1) || ((b.e1rm ?? -1) === (a.e1rm ?? -1) && b.weight * b.reps > a.weight * a.reps) ? b : a))
    return { workoutId: h.workoutId, date: h.date, weight: workingWeight(sets), sets, best }
  })
}

/** The best set ever logged for this lift, with the day it happened. */
export function bestEver(sessions: LiftSession[]): (LiftSession['best'] & { date: string }) | null {
  let top: (LiftSession['best'] & { date: string }) | null = null
  for (const s of sessions) {
    const b = s.best
    if (!top || (b.e1rm ?? -1) > (top.e1rm ?? -1) || ((b.e1rm ?? -1) === (top.e1rm ?? -1) && b.weight * b.reps > top.weight * top.reps)) top = { ...b, date: s.date }
  }
  return top
}
