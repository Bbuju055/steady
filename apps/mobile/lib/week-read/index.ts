import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { ToolContext } from '../api'
import { DEMO } from '../demo'
import { useBusyDays } from '../calendar'
import { askReadinessOnce, healthDays, useHealth } from '../health'
import { useExerciseHistory, useMe, useWatched } from '../queries'
import { dateKey } from '../schedule'
import { supabase } from '../supabase'
import { letterWorthWriting, templateLetter, type WeekSummary } from '../../../../supabase/functions/read-week/letter'
import { letterExerciseIds, weekSummary } from './letter'
import { readiness as readReadiness, type Readiness } from './readiness'
import { currentMoment, LOCAL_KINDS, readWeek, signalKey, type Signal } from './signals'
import { templateLine } from './templates'

/**
 * The line on Today. The rules engine (signals.ts) decides whether there's one thing worth saying;
 * the read-week Edge Function phrases it in Steady's voice and remembers it. Any failure, the demo,
 * or no network shows the hand-written line for the same signal, so the line is never blank by
 * accident, only on purpose.
 */

export interface WeekLine {
  id: number | null
  text: string
  signal: Signal
}

const HIDDEN_KEY = 'steady.weekline.hidden.v1'

async function hiddenToday(day: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(HIDDEN_KEY)
    const parsed = raw ? (JSON.parse(raw) as { day: string; keys: string[] }) : null
    return parsed?.day === day ? parsed.keys : []
  } catch {
    return []
  }
}

async function fetchLine(day: string, key: string, signal: Signal): Promise<WeekLine | null> {
  if ((await hiddenToday(day)).includes(key)) return null
  const fallback = templateLine(signal)
  // Health and calendar readings stay on the phone: those lines are written here, not by the model.
  if (DEMO || LOCAL_KINDS.has(signal.kind)) return { id: null, text: fallback, signal }
  try {
    const { data, error } = await supabase.functions.invoke('read-week', {
      body: { action: 'line', day, moment: signal.moment, kind: signal.kind, factsKey: key, facts: signal.facts, fallback },
    })
    if (error) throw error
    const text = typeof data?.text === 'string' && data.text.trim() ? (data.text as string) : fallback
    return { id: typeof data?.id === 'number' ? data.id : null, text, signal }
  } catch {
    return { id: null, text: fallback, signal }
  }
}

/**
 * Today's sleep, HRV and resting heart rate against the person's own baselines, from Apple Health.
 * Null when Health isn't connected or nothing has enough history; the numbers never leave the phone.
 */
export function useReadiness() {
  const connected = useHealth((h) => h.connected)
  const day = dateKey(new Date())
  return useQuery({
    queryKey: ['readiness', day],
    queryFn: async (): Promise<Readiness | null> => {
      await askReadinessOnce().catch(() => undefined)
      const r = readReadiness(await healthDays(), day)
      return r.sleep || r.hrv || r.resting ? r : null
    },
    enabled: connected && !DEMO,
    staleTime: 30 * 60_000,
    retry: false,
  })
}

export function useWeekLine(context: ToolContext | undefined, unit: 'LBS' | 'KG') {
  const now = new Date()
  const day = dateKey(now)
  const plan = context?.activePlan ?? null
  const workouts = context?.recentWorkouts ?? []

  const moment = plan ? currentMoment({ now, plan, workouts, nextSession: context?.nextSession }) : null
  const ids = moment?.session?.exercises.map((e) => e.exerciseId) ?? []
  const watchedLifts = useWatched()
  const watched = useMemo(() => watchedLifts.map((w) => w.exerciseId), [watchedLifts])
  const history = useExerciseHistory(ids, !!plan && !context?.activeWorkout)
  const health = useReadiness()
  const busy = useBusyDays()
  const pending = (q: { isLoading: boolean; fetchStatus: string }) => q.isLoading && q.fetchStatus !== 'idle'
  // Wait for Health and the calendar when they're on, so the line isn't written twice (without, then with them).
  // The watched lifts come with the profile; wait for it too.
  const me = useMe()
  const ready = !!plan && (ids.length === 0 || history.isSuccess || history.isError) && !pending(health) && !pending(busy) && !pending(me)

  const signal = useMemo(() => {
    if (!plan || !ready || context?.activeWorkout) return null
    return readWeek({ now, plan, unit, workouts, history: history.data ?? {}, nextSession: context?.nextSession, readiness: health.data ?? null, busy: busy.data ?? null, watched }).signal

  }, [plan, ready, history.data, workouts, unit, day, context?.activeWorkout, context?.nextSession, health.data, busy.data, watched])

  const key = signal ? signalKey(day, signal) : null
  const query = useQuery({
    queryKey: ['week-line', key],
    queryFn: () => fetchLine(day, key!, signal!),
    enabled: !!key,
    staleTime: Infinity,
    gcTime: 24 * 60 * 60_000,
    retry: false,
  })

  const settled = !!plan && !context?.activeWorkout && ready && (!key || query.isSuccess || query.isError)
  return { ...query, settled }
}

/** "Not useful": hide this line for today and tell the server, best effort. */
export async function dismissLine(line: WeekLine): Promise<void> {
  const day = dateKey(new Date())
  const key = signalKey(day, line.signal)
  try {
    const keys = await hiddenToday(day)
    await AsyncStorage.setItem(HIDDEN_KEY, JSON.stringify({ day, keys: [...new Set([...keys, key])] }))
  } catch {
    // Hiding is a convenience; the line simply comes back tomorrow.
  }
  if (line.id != null && !DEMO) {
    await supabase.functions.invoke('read-week', { body: { action: 'feedback', id: line.id, feedback: 'not_useful' } }).catch(() => undefined)
  }
}

export interface WeekLetter {
  id: number | null
  text: string
  weekOf: string
  calls: { day: string; kind: string; said: string; outcome: 'held' | 'missed' }[]
}

async function fetchLetter(day: string, summary: WeekSummary): Promise<WeekLetter | null> {
  if (DEMO) return { id: null, text: templateLetter(summary, []), weekOf: summary.weekOf, calls: [] }
  try {
    const { data, error } = await supabase.functions.invoke('read-week', { body: { action: 'letter', day, summary } })
    if (error) throw error
    if (typeof data?.text !== 'string' || !data.text.trim()) return null
    return { id: typeof data.id === 'number' ? data.id : null, text: data.text as string, weekOf: summary.weekOf, calls: Array.isArray(data.calls) ? data.calls : [] }
  } catch {
    return { id: null, text: templateLetter(summary, []), weekOf: summary.weekOf, calls: [] }
  }
}

/** Last week's summary, ready once its lifts' history has loaded; null when there's no letter to write. */
export function useLetterSummary(context: ToolContext | undefined, unit: 'LBS' | 'KG') {
  const now = new Date()
  const day = dateKey(now)
  const plan = context?.activePlan ?? null
  const workouts = context?.recentWorkouts ?? []
  const watched = useWatched()
  const ids = plan ? letterExerciseIds({ now, plan, workouts, watched }) : []
  const history = useExerciseHistory(ids, !!plan)
  const me = useMe()
  const ready = !!plan && (ids.length === 0 || history.isSuccess || history.isError) && !(me.isLoading && me.fetchStatus !== 'idle')
  return useMemo(() => {
    if (!plan || !ready) return null
    const summary = weekSummary({ now, plan, unit, workouts, history: history.data ?? {}, watched })
    return summary && letterWorthWriting(summary) ? summary : null

  }, [plan, ready, history.data, workouts, unit, day, watched])
}

export function useWeekLetter(summary: WeekSummary | null) {
  const day = dateKey(new Date())
  return useQuery({
    queryKey: ['week-letter', summary?.weekOf, summary?.done, summary?.watched?.map((w) => w.lift).join('|') ?? ''],
    queryFn: () => fetchLetter(day, summary!),
    enabled: !!summary,
    staleTime: Infinity,
    gcTime: 7 * 24 * 60 * 60_000,
    retry: false,
  })
}
