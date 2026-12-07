import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCalendarAccess } from './calendar'
import { useHealth } from './health'
import { clearOfflineCache } from './offline-cache'
import { keepSafeFor, recoverFor } from './keep-safe'
import { noteClaimed } from './phone-owner'
import { useWorkout, type WorkoutState } from './workout-store'

/**
 * The phone's workout belongs to one account. When a different account signs in without the
 * first one signing out in the app (an expired session, a sign-out somewhere else), the first
 * account's open workout and unsent sets are parked under its id instead of being sent with the
 * new account's sign-in, and they come back when that account signs in again.
 */

const OWNER_KEY = 'steady.owner.v1'
const parkedKey = (userId: string) => `steady.workout.parked.${userId}`

/** What belongs to an account: its workout, its unsent sets and its last weights. */
export const ACCOUNT_FIELDS = [
  'workoutId', 'sessionId', 'startedAt', 'startZone', 'session', 'startKey', 'keyed', 'exerciseOf',
  'sets', 'extras', 'cursor', 'pending', 'finishLater', 'lastWeight',
] as const satisfies readonly (keyof WorkoutState)[]

type Parked = Pick<WorkoutState, (typeof ACCOUNT_FIELDS)[number]>

export function accountPart(state: WorkoutState): Parked {
  return Object.fromEntries(ACCOUNT_FIELDS.map((k) => [k, state[k]])) as Parked
}

/** True when the phone holds anything of an account's that is worth keeping. */
export function holdsWork(p: Parked): boolean {
  return !!p.workoutId || p.pending.length > 0 || !!p.finishLater
}

let resetQueries: () => void = () => undefined

/** The app's query cache, cleared when the account changes. */
export function onAccountChange(clear: () => void) {
  resetQueries = clear
}

/**
 * Called once a sign-in is confirmed, before any screen loads. Resolves when the phone holds
 * only this account's things.
 */
export async function claimPhone(userId: string): Promise<void> {
  const owner = await AsyncStorage.getItem(OWNER_KEY).catch(() => null)
  if (owner && owner !== userId) {
    await park(owner)
    resetQueries()
    await clearOfflineCache()
    useHealth.getState().setConnected(false)
    useCalendarAccess.getState().setConnected(false)
  }
  const raw = await AsyncStorage.getItem(parkedKey(userId)).catch(() => null)
  if (raw) {
    try {
      const parked = JSON.parse(raw) as Partial<Parked>
      // Only an empty phone takes a parked workout back, so nothing of this sign-in is overwritten.
      if (!holdsWork(accountPart(useWorkout.getState()))) {
        useWorkout.setState(Object.fromEntries(ACCOUNT_FIELDS.filter((k) => k in parked).map((k) => [k, parked[k]])) as Partial<WorkoutState>)
      }
    } catch {
      // A damaged copy is dropped.
    }
    await AsyncStorage.removeItem(parkedKey(userId)).catch(() => undefined)
  }

  if (!owner) await recoverFor(userId).catch(() => 0)
  await AsyncStorage.setItem(OWNER_KEY, userId).catch(() => undefined)
  noteClaimed(userId)
  keepSafeFor(userId)
}

/** Keeps an account's workout and unsent sets on this phone, set aside until it signs in here again. */
async function park(userId: string) {
  const mine = accountPart(useWorkout.getState())
  if (holdsWork(mine)) await AsyncStorage.setItem(parkedKey(userId), JSON.stringify(mine)).catch(() => undefined)
  useWorkout.getState().finish()
  useWorkout.setState({ pending: [], lastWeight: {} })
}

/** Signing out in the app: the account's workout and unsent sets wait on this phone for it. */
export async function parkForSignOut(userId: string | null) {
  if (userId) await park(userId)
  else {
    useWorkout.getState().finish()
    useWorkout.setState({ pending: [], lastWeight: {} })
  }
}

/** The account this phone's workout belongs to, when one is recorded. */
export async function phoneOwner(): Promise<string | null> {
  return AsyncStorage.getItem(OWNER_KEY).catch(() => null)
}
