import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { api } from './api'
import { DEMO } from './demo'

/**
 * Push notifications, phone half. Off until the person turns on the weekly letter notification.
 * The server decides when to send (8 AM local on the first day of the plan week, when last week
 * had a letter); the phone only registers its token and time zone, and opens the letter on tap.
 */

interface PushState {
  enabled: boolean
  token: string | null
  set: (patch: Partial<Pick<PushState, 'enabled' | 'token'>>) => void
}

export const usePush = create<PushState>()(
  persist((set) => ({ enabled: false, token: null, set: (patch) => set(patch) }), {
    name: 'steady.push.v1',
    storage: createJSONStorage(() => AsyncStorage),
  }),
)

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: false, shouldSetBadge: false }),
})

const projectId = (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId

async function register(): Promise<string> {
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  await api.registerPushDevice({ token, timeZone, platform: Platform.OS === 'android' ? 'android' : 'ios' })
  return token
}

/** Asks for permission (the first time) and registers this phone. */
export async function enableLetterPush(): Promise<void> {
  if (DEMO) throw new Error('Notifications are off in the demo.')
  if (!Device.isDevice) throw new Error('Notifications need a real phone.')
  const current = await Notifications.getPermissionsAsync()
  const status = current.granted ? current : await Notifications.requestPermissionsAsync()
  if (!status.granted) throw new Error('Notifications are off for Steady. You can turn them on in Settings › Steady.')
  const token = await register()
  usePush.getState().set({ enabled: true, token })
}

export async function disableLetterPush(): Promise<void> {
  const { token } = usePush.getState()
  usePush.getState().set({ enabled: false, token: null })
  if (token) await api.removePushDevice(token).catch(() => undefined)
}

/** On launch: keep the server's token and time zone current, quietly. */
export async function refreshPushRegistration(): Promise<void> {
  const { enabled } = usePush.getState()
  if (!enabled || DEMO || !Device.isDevice) return
  const { granted } = await Notifications.getPermissionsAsync()
  if (!granted) return
  const token = await register()
  usePush.getState().set({ token })
}

/** Forget this phone on sign-out, so the next person doesn't get these notifications. */
export async function forgetPushDevice(): Promise<void> {
  await disableLetterPush()
}

/** Where a tapped notification wants to go, if it names a screen in the app. */
export function notificationUrl(response: Notifications.NotificationResponse | null): string | null {
  const url = response?.notification.request.content.data?.url
  return typeof url === 'string' && url.startsWith('/') ? url : null
}
