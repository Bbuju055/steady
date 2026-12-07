import AsyncStorage from '@react-native-async-storage/async-storage'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { color, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { Chip, Press, T, tap } from './ui'

const DISMISSED_KEY = 'steady.proCoachCard.dismissed.v1'

// Read once when the app loads, so by the time Today renders the answer is already here and the
// card is in the first frame instead of pushing the week down a moment later.
let dismissed: boolean | null = null
const loaded = AsyncStorage.getItem(DISMISSED_KEY)
  .then((v) => (dismissed = v === 'yes'))
  .catch(() => (dismissed = false))

/**
 * For people without Pro, the coach line on Today becomes this one small card. Closing it is for
 * good: it never comes back.
 */
export function ProCoachCard() {
  const router = useRouter()
  // Hidden until storage answers, so a dismissed card never flashes. Usually it already has.
  const [show, setShow] = useState(dismissed === false)

  useEffect(() => {
    if (dismissed !== null) return
    let live = true
    void loaded.then(() => live && setShow(dismissed === false))
    return () => {
      live = false
    }
  }, [])

  if (!show) return null

  function dismiss() {
    tap('light')
    setShow(false)
    dismissed = true
    void AsyncStorage.setItem(DISMISSED_KEY, 'yes').catch(() => undefined)
  }

  return (
    <Animated.View entering={FadeIn.duration(400)} exiting={FadeOut.duration(200)} style={styles.card}>
      <View style={styles.head}>
        <T v="bodyStrong" style={{ flex: 1 }}>Your coach</T>
        <Chip label="Pro" tone="ember" />
        <Press haptic={null} onPress={dismiss} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={styles.close}>
          <Icon name="close" size={14} tint={color.faint} />
        </Press>
      </View>
      <T v="small" style={{ marginTop: space.xs }}>
        Steady can read your week (sleep, calendar, last sessions) and tell you how hard to push today.
      </T>
      <Press haptic="light" onPress={() => router.push({ pathname: '/pro/paywall', params: { feature: 'coach' } })} accessibilityRole="button" style={{ marginTop: space.sm, alignSelf: 'flex-start' }}>
        <T v="small" style={{ color: color.ember, fontFamily: 'Inter_600SemiBold' }}>See Steady Pro</T>
      </Press>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  card: { marginTop: space.lg, padding: space.md, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  close: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
})
