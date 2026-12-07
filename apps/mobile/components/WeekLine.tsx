import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useState } from 'react'
import { Linking, Platform, StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import type { ToolContext } from '../lib/api'
import { DEMO } from '../lib/demo'
import { connectHealth, healthAvailable, useHealth } from '../lib/health'
import { color, space } from '../lib/theme'
import { dismissLine, useLetterSummary, useReadiness, useWeekLine } from '../lib/week-read'
import { letterFresh } from '../lib/week-read/letter'
import { tweakFor, useTodayTweak } from '../lib/week-read/tweak'
import { Icon } from './Icon'
import { Press, T, tap } from './ui'

/**
 * One honest line under the day's title: what Steady noticed in your training. Quiet by design:
 * no card, no icon, just an ember tick and the sentence. Long-press to say it wasn't useful,
 * which hides it for today.
 */
export function WeekLine({ context, unit }: { context: ToolContext; unit: 'LBS' | 'KG' }) {
  const { data: line, settled } = useWeekLine(context, unit)
  const qc = useQueryClient()
  const [asking, setAsking] = useState(false)
  const { tweak, apply, clear } = useTodayTweak()
  // With nothing to say, the line stays away; the Health hint still says what it's missing. Not
  // while the line is still being read, so the hint doesn't flash up and then change its words.
  if (!line) return settled ? <HealthHint alone /> : null
  const offer = line.signal.kind === 'pre_readiness_low' && line.signal.sessionId ? line.signal.sessionId : null
  const lighter = !!offer && tweakFor(tweak, offer)

  async function notUseful() {
    tap('medium')
    await dismissLine(line!)
    qc.setQueriesData({ queryKey: ['week-line'] }, null)
  }

  return (
    <Animated.View entering={FadeIn.duration(500).delay(250)} exiting={FadeOut.duration(200)} style={{ marginTop: space.lg }}>
      <Press
        haptic={null}
        onLongPress={() => {
          tap('light')
          setAsking((a) => !a)
        }}
        delayLongPress={350}
        accessibilityRole="text"
        accessibilityHint="Long-press if this wasn't useful"
        style={styles.row}
      >
        <View style={styles.tick} />
        <T v="body" style={styles.text}>{line.text}</T>
      </Press>
      {offer ? (
        <Press
          onPress={() => {
            tap('light')
            if (lighter) clear()
            else apply(offer)
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: lighter }}
          style={[styles.askButton, styles.offer, lighter && styles.offerOn]}
        >
          <T v="small" style={{ color: lighter ? color.amber : color.chalk }}>{lighter ? 'One set fewer today · Undo' : 'One set fewer today'}</T>
        </Press>
      ) : null}
      <HealthHint />
      {asking ? (
        <Animated.View entering={FadeIn.duration(180)} style={styles.ask}>
          <Press onPress={notUseful} accessibilityRole="button" style={styles.askButton}>
            <T v="small" style={{ color: color.chalk }}>Not useful</T>
          </Press>
          <Press onPress={() => setAsking(false)} accessibilityRole="button" style={styles.askButton}>
            <T v="small">Keep it</T>
          </Press>
        </Animated.View>
      ) : null}
    </Animated.View>
  )
}

const HEALTH_HINT = 'steady.healthHint.v1'

/**
 * The line reads sleep and heart rate when Apple Health shares them. When it can't (never
 * connected, or Health keeps those readings from Steady), it says so once, on one day, instead of
 * quietly leaving them out. Tapping asks for access, or opens Health when iOS won't ask again.
 */
function HealthHint({ alone = false }: { alone?: boolean }) {
  const connected = useHealth((h) => h.connected)
  const readiness = useReadiness()
  const [show, setShow] = useState<'connect' | 'shared' | null>(null)
  const missing = !connected || (readiness.isSuccess && readiness.data === null)
  useEffect(() => {
    if (DEMO || Platform.OS !== 'ios' || !missing || (connected && !readiness.isSuccess)) return
    let live = true
    void (async () => {
      const today = new Date().toDateString()
      const seen = await AsyncStorage.getItem(HEALTH_HINT).catch(() => 'x')
      if (seen && seen !== today) return
      if (!(await healthAvailable().catch(() => false))) return
      await AsyncStorage.setItem(HEALTH_HINT, today).catch(() => undefined)
      if (live) setShow(connected ? 'shared' : 'connect')
    })()
    return () => {
      live = false
    }
  }, [missing, connected, readiness.isSuccess])
  if (!show) return null
  const text =
    show === 'connect'
      ? alone
        ? 'Connect Apple Health and Steady can read your sleep and heart rate here, to say how hard to push.'
        : 'Connect Apple Health and this line reads your sleep and heart rate too.'
      : alone
        ? "Apple Health isn't sharing sleep or heart rate with Steady, so it can't say how hard to push today."
        : "Apple Health isn't sharing sleep or heart rate with Steady, so this line leaves them out."
  const act = show === 'connect' ? 'Connect' : 'Open Health'
  return (
    <Animated.View entering={FadeIn.duration(300)} exiting={FadeOut.duration(160)} style={alone ? { marginTop: space.lg } : undefined}>
      <Press
        onPress={async () => {
          tap('light')
          setShow(null)
          await AsyncStorage.setItem(HEALTH_HINT, 'done').catch(() => undefined)
          if (show === 'connect') await connectHealth().catch(() => undefined)
          else await Linking.openURL('x-apple-health://').catch(() => Linking.openSettings())
        }}
        accessibilityRole="button"
        accessibilityLabel={`${text} ${act}.`}
        style={styles.healthHint}
      >
        <T v="small" style={{ color: color.muted }}>
          {text} <T v="small" style={{ color: color.chalk }}>{act}</T>
        </T>
      </Press>
    </Animated.View>
  )
}

/**
 * At the start of a new week, a quiet way into last week's letter, under the line. The letter is
 * only written when it's opened.
 */
export function LetterEntry({ context, unit }: { context: ToolContext; unit: 'LBS' | 'KG' }) {
  const router = useRouter()
  const plan = context.activePlan
  const summary = useLetterSummary(context, unit)
  if (!plan || !summary || !letterFresh(plan, new Date())) return null
  return (
    <Animated.View entering={FadeIn.duration(500).delay(400)} style={{ marginTop: space.md }}>
      <Press onPress={() => router.push('/letter')} accessibilityRole="button" accessibilityLabel="Read last week's letter" style={styles.entry}>
        <T v="small" style={{ color: color.chalk, flex: 1 }}>Your letter for last week</T>
        <Icon name="chevron" size={14} />
      </Press>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  healthHint: { marginTop: space.sm, marginLeft: 14 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  tick: { width: 2, alignSelf: 'stretch', borderRadius: 1, backgroundColor: color.ember, marginVertical: 3 },
  text: { flex: 1, color: color.chalk, fontSize: 16, lineHeight: 23 },
  ask: { flexDirection: 'row', gap: space.sm, marginTop: space.sm, marginLeft: space.md + 2 },
  offer: { alignSelf: 'flex-start', marginTop: space.sm, marginLeft: space.md + 2 },
  offerOn: { borderColor: color.amber },
  askButton: { paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
})
