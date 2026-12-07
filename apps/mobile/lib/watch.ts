import { useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'
import { onWatchAction, updateWatch, type WatchAction } from '../modules/watch-link'
import { useToolContext } from './queries'

/**
 * What the Apple Watch app shows, sent from the phone (targets/watch/WatchState.swift decodes
 * this exact shape). The phone stays the source of truth: the watch only asks it to start a
 * workout, log a set or skip rest, and shows whatever comes back.
 */
export interface WatchToday {
  sessionId: string
  name: string
  detail: string

  inProgress: boolean
}

export interface WatchWorkout {
  sessionId: string
  exercise: string
  setNumber: number
  setCount: number
  weight: number
  reps: number
  unit: 'lb' | 'kg'

  step: number

  restEndsAt: number | null

  restSeconds: number | null

  next: string | null

  complete: boolean
}

interface WatchState {
  v: 1
  today: WatchToday | null
  workout: WatchWorkout | null
}

let state: WatchState = { v: 1, today: null, workout: null }
let lastSent = ''

function publish(next: Partial<WatchState>) {
  state = { ...state, ...next }
  const json = JSON.stringify(state)
  if (json === lastSent) return
  lastSent = json
  updateWatch(json)
}

/** Keeps the watch's "today" card current, and opens a workout when the watch starts one. */
export function useWatchToday() {
  const router = useRouter()
  const { data } = useToolContext()
  useEffect(() => {
    const next = data?.activeWorkout?.session ?? data?.nextSession ?? null
    publish({
      today: next
        ? {
            sessionId: next.id,
            name: next.name,
            detail: `${next.exercises.length} exercises · ${next.estimatedMinutes ?? 0} min`,
            inProgress: data?.activeWorkout?.session?.id === next.id,
          }
        : null,
    })
  }, [data])

  useEffect(
    () =>
      onWatchAction((a) => {
        if (a.action === 'start') router.push(`/workout/${a.sessionId}`)
      }),
    [router],
  )
}

/** Sends the workout in progress to the watch while gym mode is open, and runs its actions. */
export function useWatchWorkout(workout: WatchWorkout | null, handlers: { logSet: (weight: number, reps: number) => void; skipRest: () => void }) {
  const ref = useRef(handlers)
  ref.current = handlers
  useEffect(() => {
    publish({ workout })
  }, [workout])
  useEffect(() => () => publish({ workout: null }), [])
  useEffect(
    () =>
      onWatchAction((a: WatchAction) => {
        if (a.action === 'logSet') ref.current.logSet(a.weight, a.reps)
        else if (a.action === 'skipRest') ref.current.skipRest()
      }),
    [],
  )
}

/** Signing out: the watch goes back to "Open Steady on your iPhone". */
export function clearWatch() {
  publish({ today: null, workout: null })
}
