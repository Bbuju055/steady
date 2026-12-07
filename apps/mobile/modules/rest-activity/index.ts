import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

interface RestActivityNative {
  start(startedAtMs: number, endsAtMs: number, title: string, next: string): Promise<boolean | { shown: boolean; pushToken: string }>
  end(cancelAlert: boolean): Promise<void>
  status(): Promise<RestStatus>
  prepare(): Promise<boolean>
  /** Builds before late push tokens were reported don't have this. */
  addListener?(event: 'onPushToken', listener: (e: { token: string }) => void): { remove(): void }
}

export interface RestStatus {
  liveActivities: boolean

  notifications: 'granted' | 'denied' | 'notDetermined'
}

const native = Platform.OS === 'ios' ? requireOptionalNativeModule<RestActivityNative>('RestActivity') : null

/**
 * Shows the rest countdown on the lock screen and schedules the rest-done alert. pushToken (hex)
 * lets the server end the countdown at 0:00 while the phone is locked; null on older builds.
 */
export async function startRest(startedAt: number, endsAt: number, title: string, next: string): Promise<{ shown: boolean; pushToken: string | null }> {
  if (!native) return { shown: false, pushToken: null }
  try {
    const r = await native.start(startedAt, endsAt, title, next)
    if (typeof r === 'boolean') return { shown: r, pushToken: null }
    return { shown: r.shown, pushToken: r.pushToken || null }
  } catch (error) {
    console.warn('Lock-screen rest timer could not start.', error)
    return { shown: false, pushToken: null }
  }
}

/**
 * Calls back when the countdown's push token arrives after startRest returned (it can take a
 * few seconds on a slow connection) or when iOS rotates it. No-op on builds without it.
 */
export function onRestPushToken(listener: (token: string) => void): () => void {
  if (!native || typeof native.addListener !== 'function') return () => undefined
  const sub = native.addListener('onPushToken', (e) => {
    if (e?.token) listener(e.token)
  })
  return () => sub.remove()
}

/** Removes the lock-screen countdown; cancelAlert for a rest skipped before it ran out. */
export async function endRest(cancelAlert: boolean): Promise<void> {
  if (!native) return
  try {
    await native.end(cancelAlert)
  } catch (error) {
    console.warn('Lock-screen rest timer could not end.', error)
  }
}

/** Whether iOS allows the lock-screen timer and the rest-done alert; null where there's no native module. */
export async function restStatus(): Promise<RestStatus | null> {
  if (!native) return null
  return native.status()
}

/** Asks once for permission to buzz when rest ends; call before the first rest of a workout. */
export async function prepareRest(): Promise<void> {
  if (!native) return
  try {
    await native.prepare()
  } catch (error) {
    console.warn('Could not ask for rest-done alerts.', error)
  }
}
