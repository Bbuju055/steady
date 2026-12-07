import type { WorkoutDetail } from './api'
import { toKg } from './units'

/**
 * Before a workout is finished, the phone compares what it logged with what the server
 * holds. Any set the server refused or never got (a call dropped on a 4xx, a workout that
 * was replaced) is sent again, so Finish never closes a workout with sets missing.
 */

export interface LocalWorkout {
  sets: Record<string, { weight: number; reps: number; status: 'done' | 'skipped'; rir?: number }[]>
  extras: Record<string, { kind: 'warmup' | 'drop'; weight: number; reps: number }[]>

  exerciseOf?: Record<string, string>
}

export interface Resend {
  kind: 'log' | 'correct' | 'extra'
  exerciseId: string

  slot?: string
  setNumber: number
  status: 'done' | 'skipped'
  reps: number
  weight: number
  rir?: number
  extraKind?: 'warmup' | 'drop'
}

const SAME_KG = 0.25

type Remote = Pick<WorkoutDetail, 'exercises'>['exercises'][number]

export function missingFromServer(local: LocalWorkout, server: Pick<WorkoutDetail, 'exercises'>, kg: boolean): Resend[] {
  const exerciseOf = (slot: string) => local.exerciseOf?.[slot] ?? slot
  const isRow = (slot: string) => exerciseOf(slot) !== slot
  // A row's log on the server: the one with its slot, else the exercise's log written without one.
  const remoteFor = (slot: string): Remote | undefined => {
    const exerciseId = exerciseOf(slot)
    if (!isRow(slot)) return server.exercises.find((e) => e.exerciseId === exerciseId)
    return server.exercises.find((e) => e.exerciseId === exerciseId && e.slot === slot) ?? server.exercises.find((e) => e.exerciseId === exerciseId && !e.slot)
  }
  const out: Resend[] = []
  for (const [slot, list] of Object.entries(local.sets)) {
    const remote = remoteFor(slot)?.sets ?? []
    const exerciseId = exerciseOf(slot)
    const row = isRow(slot) ? { slot } : {}
    list.forEach((set, i) => {
      const r = remote[i]
      const base = { exerciseId, ...row, setNumber: i + 1, status: set.status, reps: set.reps, weight: set.weight, ...(set.rir !== undefined ? { rir: set.rir } : {}) }
      if (!r) return out.push({ kind: 'log', ...base })
      const skipped = set.status === 'skipped'
      const same = skipped
        ? r.status === 'skipped'
        : r.status !== 'skipped' && r.reps === set.reps && Math.abs(r.weightKg - toKg(set.weight, kg)) <= SAME_KG
      if (!same) out.push({ kind: 'correct', ...base })
    })
  }
  for (const [slot, list] of Object.entries(local.extras)) {
    const have = remoteFor(slot)?.extraSets.length ?? 0
    const row = isRow(slot) ? { slot } : {}
    for (const x of list.slice(have)) out.push({ kind: 'extra', exerciseId: exerciseOf(slot), ...row, setNumber: 0, status: 'done', reps: x.reps, weight: x.weight, extraKind: x.kind })
  }
  return out
}
