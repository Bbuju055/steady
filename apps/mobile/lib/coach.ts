import AsyncStorage from '@react-native-async-storage/async-storage'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ApiError, type Plan, type PlanEdit, type WatchedLift, type WorkoutSummary } from './api'
import { coachTurns } from './coach-turns'
import { DEMO } from './demo'
import { dateKey, weekdayOf, workoutTime } from './schedule'
import { displayName } from './session-helpers'
import { supabase } from './supabase'
import { fromKg } from './units'

/**
 * The coach: a chat about your plan (Supabase Edge Function "coach"). It can propose plan edits;
 * they only change anything when you tap Apply, through the same versioned edits as the editor.
 */

export interface CoachProposal {
  summary: string
  edits: PlanEdit[]
}

/** A change to the lifts Steady watches: the full new list. */
export interface CoachWatch {
  summary: string
  exerciseIds: string[]
}

export interface CoachMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  proposal?: CoachProposal
  watch?: CoachWatch

  status?: 'applied' | 'declined'
}

interface CoachState {
  threads: Record<string, CoachMessage[]>
  add: (planId: string, message: CoachMessage) => void
  mark: (planId: string, id: string, status: 'applied' | 'declined') => void
  clear: (planId: string) => void
}

export const useCoach = create<CoachState>()(
  persist(
    (set) => ({
      threads: {},
      add: (planId, message) => set((s) => ({ threads: { ...s.threads, [planId]: [...(s.threads[planId] ?? []), message] } })),
      mark: (planId, id, status) =>
        set((s) => ({ threads: { ...s.threads, [planId]: (s.threads[planId] ?? []).map((m) => (m.id === id ? { ...m, status } : m)) } })),
      clear: (planId) => set((s) => ({ threads: { ...s.threads, [planId]: [] } })),
    }),
    { name: 'steady.coach.v1', storage: createJSONStorage(() => AsyncStorage) },
  ),
)

/** The plan and recent training, compact, for the coach to read. Ids are the ones edits use. */
export function coachContext(plan: Plan, workouts: WorkoutSummary[], kg: boolean, watched: WatchedLift[] = []) {
  const u = kg ? 'kg' : 'lb'
  return {
    today: dateKey(new Date()),
    watching: watched.map((w) => ({ exerciseId: w.exerciseId, name: w.name })),
    weekday: weekdayOf(new Date()),
    unit: u,
    plan: {
      name: plan.name,
      goal: plan.goal,
      week: `${plan.currentWeek} of ${plan.weeksTotal}`,
      scheduleMode: plan.scheduleMode,
      weekStartsOn: plan.weekStartsOn,
      daysPerWeek: plan.daysPerWeek,
      progression: plan.progressionRules?.rules ?? null,
      sessions: plan.sessions.map((s) => ({
        sessionId: s.id,
        name: s.name,
        kind: s.kind,
        weekday: s.weekday,
        minutes: s.estimatedMinutes,
        exercises: s.exercises.map((e) => ({
          sessionExerciseId: e.id,
          exerciseId: e.exerciseId,
          name: displayName(e),
          sets: e.sets,
          reps: e.amrap ? 'max' : `${e.repsMin}-${e.repsMax}${e.perSide ? ' per side' : ''}`,
          restSeconds: e.restSeconds,
          superset: e.supersetGroup,
          target: e.suggestedWeightKg != null ? `${fromKg(e.suggestedWeightKg, kg)} ${u}` : null,
          notes: e.notes,
        })),
      })),
    },
    recentWorkouts: workouts.slice(0, 12).map((w) => ({ date: dateKey(new Date(workoutTime(w) ?? w.startedAt)), session: w.sessionName, sets: w.sets, minutes: w.minutes, felt: w.feeling })),
  }
}

export async function askCoach(messages: CoachMessage[], context: unknown): Promise<{ reply: string; proposal: CoachProposal | null; watch: CoachWatch | null }> {
  const turns = coachTurns(messages)
  if (DEMO) {
    return { reply: 'In the demo the coach is offline. Sign in to ask about your plan and get changes you can apply.', proposal: null, watch: null }
  }
  const { data, error } = await supabase.functions.invoke('coach', { body: { messages: turns, context } })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const res = error.context as Response
      const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null
      if (res.status === 402 || body?.code === 'PRO_REQUIRED') throw new ApiError(body?.error ?? 'The coach is part of Steady Pro.', 402, 'PRO_REQUIRED')
      throw new Error(body?.error ?? 'The coach is unavailable right now.')
    }
    throw new Error('Could not reach the coach. Check your connection.')
  }
  const reply = (data as { reply?: unknown })?.reply
  const proposal = (data as { proposal?: CoachProposal | null })?.proposal ?? null
  const rawWatch = (data as { watch?: CoachWatch | null })?.watch
  const watch = rawWatch && typeof rawWatch.summary === 'string' && Array.isArray(rawWatch.exerciseIds) ? rawWatch : null
  if (typeof reply !== 'string') throw new Error('The coach sent back something unreadable.')
  return { reply, proposal, watch }
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** One edit in plain words, using the plan's names. */
export function describeEdit(edit: PlanEdit, plan: Plan): string {
  const session = (id: string) => plan.sessions.find((s) => s.id === id)
  const exercise = (id: string) => {
    for (const s of plan.sessions) {
      const e = s.exercises.find((x) => x.id === id)
      if (e) return { name: displayName(e), session: s.name }
    }
    return null
  }
  switch (edit.type) {
    case 'plan.update':
      return [edit.name ? `Rename the plan to "${edit.name}"` : '', edit.goal !== undefined ? `Set the goal to "${edit.goal ?? 'none'}"` : ''].filter(Boolean).join('; ')
    case 'schedule.set':
      return edit.mode === 'ROTATION' ? 'Train in order, any day' : `Train on ${(edit.trainingDays ?? []).map((d) => WEEKDAYS[d]).join(', ') || 'the same days'}`
    case 'session.update':
      return `${session(edit.sessionId)?.name ?? 'A day'}: ${[edit.name ? `rename to "${edit.name}"` : '', edit.subtitle !== undefined ? 'new subtitle' : '', edit.note !== undefined ? 'new note' : ''].filter(Boolean).join(', ')}`
    case 'session.move':
      return `Move ${session(edit.sessionId)?.name ?? 'a day'} to ${WEEKDAYS[edit.weekday]}${edit.weekOf ? ' this week only' : ''}`
    case 'session.reorder':
      return 'Reorder the days'
    case 'week.arrange': {
      const parts = [
        ...edit.moves.map((m) => `${session(m.sessionId)?.name ?? 'a day'} on ${WEEKDAYS[m.weekday]}`),
        ...edit.skips.map((k) => `skip ${session(k.sessionId)?.name ?? 'a day'}`),
      ]
      return `This week: ${parts.join(', ') || 'back to the usual days'}`
    }
    case 'exercise.update': {
      const e = exercise(edit.sessionExerciseId)
      const parts = [
        edit.sets != null ? `${edit.sets} sets` : '',
        edit.repsMin != null || edit.repsMax != null ? `${edit.repsMin ?? '?'}–${edit.repsMax ?? '?'} reps` : '',
        edit.restSeconds != null ? `${edit.restSeconds}s rest` : '',
        edit.warmupSets != null ? (edit.warmupSets ? `${edit.warmupSets} warm-up set${edit.warmupSets === 1 ? '' : 's'} first` : 'no warm-up sets') : '',
        edit.customName !== undefined ? `call it "${edit.customName ?? 'its library name'}"` : '',
        edit.notes !== undefined ? 'new note' : '',
      ].filter(Boolean)
      return `${e ? `${e.session}: ${e.name}` : 'An exercise'} → ${parts.join(', ') || 'updated'}`
    }
    case 'exercise.add':
      return `${session(edit.sessionId)?.name ?? 'A day'}: add ${edit.customName ? `"${edit.customName}"` : 'an exercise'}, ${edit.sets} × ${edit.repsMin}–${edit.repsMax}`
    case 'exercise.remove': {
      const e = exercise(edit.sessionExerciseId)
      return e ? `${e.session}: remove ${e.name}` : 'Remove an exercise'
    }
    case 'exercise.reorder':
      return `${session(edit.sessionId)?.name ?? 'A day'}: new exercise order`
    case 'exercise.swap': {
      const e = exercise(edit.sessionExerciseId)
      return e ? `${e.session}: swap ${e.name} for another exercise` : 'Swap an exercise'
    }
    case 'exercise.superset':
      return `${session(edit.sessionId)?.name ?? 'A day'}: pair ${edit.sessionExerciseIds.map((id) => exercise(id)?.name ?? 'an exercise').join(' + ')} as a superset`
    case 'exercise.unsuperset': {
      const e = exercise(edit.sessionExerciseId)
      return e ? `${e.session}: take ${e.name} out of its superset` : 'Undo a superset'
    }
  }
}
