import { Redirect, useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { Icon } from '../components/Icon'
import { TopBar } from '../components/TopBar'
import { WatchButton } from '../components/WatchButton'
import type { Plan, WatchedLift } from '../lib/api'
import { Button, ErrorState, Rise, Screen, Spinner, T } from '../components/ui'
import { useHasPro } from '../lib/pro'
import { useMe, useToolContext, useWatched } from '../lib/queries'
import { displayName } from '../lib/session-helpers'
import { color, space } from '../lib/theme'
import { useLetterSummary, useWeekLetter } from '../lib/week-read'

/**
 * The weekly letter: what Steady read in the week that just ended, and which of its calls held.
 * Letter first; this week's weight and photos sit underneath, so the check-in habit carries on.
 */
export default function Letter() {
  const router = useRouter()
  const context = useToolContext()
  const { data: me } = useMe()
  const summary = useLetterSummary(context.data, me?.displayWeightUnit ?? 'LBS')
  const hasPro = useHasPro()
  // The letter is part of Steady Pro; without it, nothing is sent to be written.
  const letter = useWeekLetter(hasPro ? summary : null)

  if (!hasPro) return <Redirect href={{ pathname: '/pro/paywall', params: { feature: 'letter' } }} />
  if (context.isLoading) return <Spinner />
  if (context.error) return <Screen bar={<TopBar title="Your week" />}><ErrorState message={(context.error as Error).message} onRetry={() => void context.refetch()} /></Screen>

  const range = summary ? weekRange(summary.weekOf) : null
  const paragraphs = letter.data?.text.split(/\n\s*\n/).filter((p) => p.trim()) ?? []
  const plan = context.data?.activePlan ?? null

  return (
    <Screen bar={<TopBar title="Your week" />}>
      <Rise i={0}>
        <T v="eyebrow">{range ?? 'Last week'}</T>
      </Rise>

      {!summary && context.data ? (
        <Rise i={1} style={{ marginTop: space.lg }}>
          <T v="title">No letter this week</T>
          <T v="body" style={{ color: color.muted, marginTop: space.sm }}>
            Steady writes one when last week had at least two sessions logged. It'll be here at the start of next week.
          </T>
        </Rise>
      ) : letter.isLoading || (summary && !letter.data && letter.isFetching) ? (
        <Animated.View entering={FadeIn.duration(300)} style={{ marginTop: space.xl, gap: space.md }}>
          <View style={styles.writing} />
          <View style={[styles.writing, { width: '86%' }]} />
          <View style={[styles.writing, { width: '62%' }]} />
          <T v="small" style={{ marginTop: space.sm }}>Reading your week…</T>
        </Animated.View>
      ) : paragraphs.length ? (
        <Animated.View entering={FadeIn.duration(500)} style={{ marginTop: space.lg, gap: space.lg }}>
          {paragraphs.map((p, i) => (
            <T key={i} v="body" style={styles.letter}>{p.trim()}</T>
          ))}
        </Animated.View>
      ) : summary ? (
        <View style={{ marginTop: space.lg }}>
          <ErrorState message="Your letter couldn't be written just now." onRetry={() => void letter.refetch()} />
        </View>
      ) : null}

      {paragraphs.length && plan ? <FollowLifts text={letter.data!.text} plan={plan} /> : null}

      <Rise i={2} style={{ marginTop: space.xxl }}>
        <View style={styles.rule} />
        <T v="heading" style={{ marginTop: space.xl }}>This week's check-in</T>
        <T v="small" style={{ marginTop: 4 }}>Your weight, a few photos and a note. Only you can see them.</T>
        <Button label="Add this week's check-in" kind="secondary" style={{ marginTop: space.md }} onPress={() => router.push('/check-in')} icon={<Icon name="camera" size={16} />} />
        <Button label="See past check-ins" kind="ghost" style={{ marginTop: space.sm }} onPress={() => router.push('/check-ins')} />
      </Rise>
    </Screen>
  )
}

function FollowLifts({ text, plan }: { text: string; plan: Plan }) {
  const watched = useWatched()
  const [error, setError] = useState<string | null>(null)
  const named = useMemo(() => liftsNamed(text, plan), [text, plan])
  // Watched lifts first (so they can be let go of here too), then the ones this letter names.
  const lifts: WatchedLift[] = [...watched, ...named.filter((n) => !watched.some((w) => w.exerciseId === n.exerciseId))].slice(0, 8)
  if (!lifts.length) return null
  return (
    <Rise i={1} style={{ marginTop: space.xl }}>
      <T v="heading">{watched.length ? 'Lifts I’m watching' : 'Want me to watch a lift?'}</T>
      <T v="small" style={{ marginTop: 4 }}>
        Tap one and I’ll follow it. On its days the Today line leads with it, and each letter tracks it week over week. Up to three.
      </T>
      <View style={styles.chips}>
        {lifts.map((l) => (
          <WatchButton key={l.exerciseId} lift={l} label={l.name} onError={setError} />
        ))}
      </View>
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{error}</T> : null}
    </Rise>
  )
}

/** Plan lifts the letter mentions by name, in the order it mentions them. A name inside a longer one ("Bench Press" in "Barbell Bench Press") doesn't count. */
function liftsNamed(text: string, plan: Plan): WatchedLift[] {
  const lower = text.toLowerCase()
  const found: { lift: WatchedLift; at: number; end: number }[] = []
  for (const s of plan.sessions) {
    for (const e of s.exercises) {
      if (found.some((f) => f.lift.exerciseId === e.exerciseId)) continue
      const name = displayName(e)
      const match = new RegExp(`(^|[^a-z0-9])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).exec(lower)
      if (match) {
        const at = match.index + match[1].length
        found.push({ lift: { exerciseId: e.exerciseId, name }, at, end: at + name.length })
      }
    }
  }
  return found
    .filter((f) => !found.some((g) => g !== f && g.at <= f.at && g.end >= f.end && g.end - g.at > f.end - f.at))
    .sort((a, b) => a.at - b.at)
    .map((f) => f.lift)
}

function weekRange(weekOf: string): string {
  const [y, m, d] = weekOf.split('-').map(Number)
  const start = new Date(y, m - 1, d)
  const end = new Date(y, m - 1, d + 6)
  const fmt = (x: Date) => x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return `${fmt(start)} – ${fmt(end)}`
}

const styles = StyleSheet.create({
  letter: { color: color.chalk, fontSize: 17, lineHeight: 27 },
  writing: { height: 12, borderRadius: 6, backgroundColor: color.line, width: '100%' },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: color.line },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
})
