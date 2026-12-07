import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold } from '@expo-google-fonts/inter'
import { JetBrainsMono_500Medium, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono'
import * as Sentry from '@sentry/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import * as Notifications from 'expo-notifications'
import { Stack, usePathname, useRouter, useSegments } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef, useState } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { Spinner } from '../components/ui'
import { onAccountChange } from '../lib/account-guard'
import { AuthProvider, useAuth } from '../lib/auth'
import { useFigures } from '../lib/figures'
import { startAutoSend } from '../lib/auto-send'
import { startKeepSafe } from '../lib/keep-safe'
import { startOfflineCache } from '../lib/offline-cache'
import { identifyPurchaser, useProListener } from '../lib/pro'
import { notificationUrl, refreshPushRegistration } from '../lib/push'
import { color } from '../lib/theme'

// Crash reporting is opt-in: set EXPO_PUBLIC_SENTRY_DSN to enable it.
if (process.env.EXPO_PUBLIC_SENTRY_DSN) {
  Sentry.init({ dsn: process.env.EXPO_PUBLIC_SENTRY_DSN, tracesSampleRate: 0.2, sendDefaultPii: false })
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
})
// The last good plan and account, kept on the phone so the app works with no signal.
const offlineReady = startOfflineCache(queryClient).catch(() => undefined)

onAccountChange(() => queryClient.clear())

startAutoSend(queryClient)

startKeepSafe()

function Gate() {
  const { ready, signedIn, userId } = useAuth()
  const segments = useSegments()
  const router = useRouter()

  const pathname = usePathname()
  const pending = useRef<string | null>(null)
  useEffect(() => {
    if (!ready) return
    const inAuth = segments[0] === '(auth)'
    if (!signedIn && !inAuth) {
      if (segments[0] === 'share') pending.current = pathname.split('/').pop() || null
      router.replace('/(auth)/sign-in')
    } else if (signedIn && inAuth) {
      const token = pending.current
      pending.current = null
      if (token) router.replace({ pathname: '/share/[token]', params: { token } })
      else router.replace('/(tabs)')
    }
  }, [ready, signedIn, segments, pathname, router])

  useEffect(() => {
    if (ready) void identifyPurchaser(signedIn ? userId : null)
  }, [ready, signedIn, userId])
  useProListener()

  useEffect(() => {
    if (ready && signedIn) void useFigures.getState().refresh()
  }, [ready, signedIn])

  // Notifications: keep this phone's registration current, and open what a tapped one points at.
  const lastResponse = Notifications.useLastNotificationResponse()
  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (ready && signedIn) void refreshPushRegistration().catch(() => undefined)
  }, [ready, signedIn])
  useEffect(() => {
    const url = notificationUrl(lastResponse ?? null)
    const id = lastResponse?.notification.request.identifier ?? null
    if (!ready || !signedIn || !url || !id || opened.current === id) return
    opened.current = id
    router.push(url as never)
  }, [ready, signedIn, lastResponse, router])

  if (!ready) return <Spinner />
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg }, animation: 'slide_from_right', gestureEnabled: true, fullScreenGestureEnabled: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
      <Stack.Screen name="import/index" options={{ presentation: 'modal' }} />
      <Stack.Screen name="import/[id]" />
      <Stack.Screen name="pro/paywall" options={{ presentation: 'modal', gestureEnabled: true }} />
      <Stack.Screen name="session/[id]" />
      <Stack.Screen name="workout/[id]" options={{ gestureEnabled: false, animation: 'slide_from_bottom' }} />
    </Stack>
  )
}

function RootLayout() {
  const [loaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    JetBrainsMono_500Medium,
    JetBrainsMono_700Bold,
  })
  // Usually ready long before the fonts; waiting means Today never flashes an error offline.
  const [cacheReady, setCacheReady] = useState(false)
  useEffect(() => {
    let live = true
    void offlineReady.then(() => live && setCacheReady(true))
    return () => {
      live = false
    }
  }, [])

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.bg }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <StatusBar style="light" />
            {loaded && cacheReady ? <Gate /> : <Spinner />}
          </AuthProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

export default process.env.EXPO_PUBLIC_SENTRY_DSN ? Sentry.wrap(RootLayout) : RootLayout
