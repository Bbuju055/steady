import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Session } from '../api'
import { dateKey } from '../schedule'
import type { TodayTweak } from './readiness'

/**
 * The one-tap change a low-readiness line offers: one set fewer on each lift, for today's session
 * only. It lives on the phone, applies in the workout screen, and is gone tomorrow; the plan
 * itself never changes.
 */

interface TweakState {
  tweak: TodayTweak | null
  apply: (sessionId: string) => void
  clear: () => void
}

export const useTodayTweak = create<TweakState>()(
  persist(
    (set) => ({
      tweak: null,
      apply: (sessionId) => set({ tweak: { kind: 'drop_last_set', sessionId, day: dateKey(new Date()) } }),
      clear: () => set({ tweak: null }),
    }),
    { name: 'steady.today-tweak.v1', storage: createJSONStorage(() => AsyncStorage) },
  ),
)

/** Whether today's tweak applies to this session. */
export function tweakFor(tweak: TodayTweak | null, sessionId: string, now = new Date()): boolean {
  return !!tweak && tweak.kind === 'drop_last_set' && tweak.sessionId === sessionId && tweak.day === dateKey(now)
}

/** The session with one set fewer on each lift (never below one). */
export function withTweak(session: Session): Session {
  return { ...session, exercises: session.exercises.map((e) => ({ ...e, sets: Math.max(1, e.sets - 1) })) }
}
