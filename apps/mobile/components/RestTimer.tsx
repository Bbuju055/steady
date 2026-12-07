import { memo, useEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Linking, StyleSheet, View } from 'react-native'
import Animated, {
  Easing, FadeIn, FadeInDown, FadeOut, LinearTransition, useAnimatedProps, useAnimatedStyle, useSharedValue, withSequence, withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle } from 'react-native-svg'
import type { Exercise } from '../lib/api'
import { restStatus } from '../modules/rest-activity'
import { color, radius, space } from '../lib/theme'
import { ExerciseVisual, hasVisual } from './ExerciseVisual'
import { Icon } from './Icon'
import { Button, Press, T, tap } from './ui'
import { useHoldRepeat } from './useHoldRepeat'

const ACircle = Animated.createAnimatedComponent(Circle)
const SIZE = 200
const R = 96
const C = 2 * Math.PI * R
const STROKE = 6
const STAGE = SIZE - 30

const GET_SET = 10
const REFILL_MS = 450

/*
 * Copy rules for gym mode (keep the set screen, rest screen, lock screen and Watch in step):
 * - "Log" is the only verb for saving a set.
 * - A set is always "Set 3 of 4". A set from the exercise before reads "Belt Squat · Set 4 of 4".
 * - A weight always carries its unit ("45 lb", "20 kg") or reads "BW". A set reads "45 lb × 10".
 * - The target reads "Aim 8–10 reps". Progress counts exercises: "Exercise 2 of 9".
 */

export interface RestNext {
  exercise: Pick<Exercise, 'slug'>
  name: string

  isNew: boolean
  setNumber: number
  setCount: number

  warmup?: boolean

  aim: string

  aimShort: string
  repsLabel: string
  cue: string | null
}

export interface RestJustDone {
  label: string

  value: string

  editable?: boolean
}

export function clock(ms: number) {
  const s = Math.ceil(Math.abs(ms) / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const HINT_SEEN = 'steady.restAlertsHint.v1'

/** What iOS is keeping from rest, in a few words, or null when nothing is off. */
export function alertsOffText(status: { liveActivities: boolean; notifications: string } | null): string | null {
  if (!status) return null
  const alerts = status.notifications === 'denied'
  if (alerts && !status.liveActivities) return 'Rest-done alerts and the lock-screen timer are off'
  if (alerts) return "Rest-done alerts are off, so you won't get a buzz"
  if (!status.liveActivities) return 'The lock-screen rest timer is off'
  return null
}

/**
 * Once, on the first rest where iOS keeps the alert or the lock-screen timer from Steady: a quiet
 * line that says so and opens Settings. After that the You tab keeps the same switch.
 */
function AlertsOffHint({ visible }: { visible: boolean }) {
  const [text, setText] = useState<string | null>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (!visible) {
      setText(null)
      return
    }
    if (asked.current) return
    asked.current = true
    void (async () => {
      if (await AsyncStorage.getItem(HINT_SEEN).catch(() => '1')) return
      const line = alertsOffText(await restStatus().catch(() => null))
      if (!line) return
      setText(line)
      await AsyncStorage.setItem(HINT_SEEN, '1').catch(() => undefined)
    })()
  }, [visible])
  if (!text) return null
  return (
    <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}>
      <Press onPress={() => void Linking.openSettings()} accessibilityLabel={`${text}. Open Settings to turn them on.`} style={styles.hint}>
        <T v="small" style={{ fontSize: 12, color: color.muted, textAlign: 'center' }}>
          {text}. <T v="small" style={{ fontSize: 12, color: color.chalk }}>Turn on in Settings</T>
        </T>
      </Press>
    </Animated.View>
  )
}

/** Milliseconds until rest ends, ticking. Negative once rest is over. Only the component that shows time should use this. */
function useRemaining(endsAt: number | null) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (endsAt == null) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [endsAt])
  return endsAt == null ? 0 : endsAt - now
}

/**
 * Rest is where the next set happens. The ring drains around the 3D demo of what's next, the next
 * set's weight and reps are set here once, and the big button logs it. When rest runs out the screen
 * stays and counts the time over. Back opens the full set screen; rest keeps counting in its top bar.
 *
 * It stays mounted for the whole workout and fades in and out, so the 3D figure is already drawn when
 * rest starts. Only the clock and the ring follow the timer; the figure and the card never redraw for it.
 */
export function RestTimer({
  visible, endsAt, total, progressLabel, next, justDone, weight, weightEmpty, reps, unitLabel, step, emptyStart, onWeight, onReps, onEditJustDone, onUndoJustDone, onAdd, onBack, onLog,
}: {
  visible: boolean
  endsAt: number | null
  total: number

  progressLabel: string
  next: RestNext
  justDone: RestJustDone | null
  weight: number
  /** No weight yet for a loaded exercise you've never done: show a blank to fill instead of 0. */
  weightEmpty: boolean
  reps: number
  unitLabel: string
  step: number
  emptyStart: number
  onWeight: (w: number) => void
  onReps: (r: number) => void
  onEditJustDone: () => void

  onUndoJustDone?: () => void
  onAdd: () => void
  onBack: () => void
  onLog: () => void
}) {
  const insets = useSafeAreaInsets()
  const shown = useSharedValue(visible ? 1 : 0)
  useEffect(() => {
    shown.value = withTiming(visible ? 1 : 0, { duration: visible ? 240 : 180, easing: Easing.out(Easing.cubic) })
  }, [visible, shown])
  const rootStyle = useAnimatedStyle(() => ({ opacity: shown.value }))
  // The clock and card settle up into place; the Log button doesn't move, so rest forms around it.
  const riseStyle = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - shown.value) * 18 }] }))

  const setWord = next.warmup ? 'Warm-up' : 'Set'
  const weightText = weightEmpty ? null : weight === 0 ? 'BW' : `${weight} ${unitLabel}`
  const lessWeight = () => onWeight(weightEmpty ? 0 : Math.max(0, Math.round((weight - step) * 100) / 100))
  const moreWeight = () => onWeight(weightEmpty ? emptyStart : Math.round((weight + step) * 100) / 100)

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[styles.overlay, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.lg }, rootStyle]}
    >
      <View style={styles.bar}>
        <Press onPress={onBack} accessibilityLabel="Back to the set screen. Rest keeps counting." style={styles.back}>
          <Icon name="back" size={18} />
          <T v="bodyStrong" style={{ fontSize: 14 }}>Back</T>
        </Press>
        <T v="bodyStrong" style={{ flex: 1, textAlign: 'center' }}>Rest</T>
        <View style={styles.count}><T v="small" style={{ fontSize: 12 }}>{progressLabel}</T></View>
      </View>

      {/* Fixed height, pinned to the top: nothing below can push the ring around. */}
      <Animated.View style={[styles.clock, riseStyle]}>
        <View style={{ width: SIZE, height: SIZE + 8, alignItems: 'center' }}>
          <Stage exercise={next.exercise} playing={visible} fallback={`${next.setNumber}/${next.setCount}`} />
          <Ring endsAt={endsAt} total={total} />
          <View style={styles.tag} accessibilityLabel={`Next: ${next.name}`}>
            <T v="small" numberOfLines={1} style={{ fontSize: 11, color: color.chalk }}>
              <T v="small" style={{ fontSize: 11, color: next.warmup ? color.amber : color.ember }}>Next</T> · {next.warmup ? `Warm-up ${next.setNumber} of ${next.setCount}` : next.name}
            </T>
          </View>
        </View>
        <Clock endsAt={endsAt} onAdd={onAdd} />
        <AlertsOffHint visible={visible} />
      </Animated.View>

      <View style={{ flex: 1 }} />

      <Animated.View layout={LinearTransition.springify().damping(22)} style={[styles.card, riseStyle]}>
        {justDone ? (
          <Animated.View key={`${justDone.label}|${justDone.value}`} entering={FadeInDown.duration(260)} style={styles.justDone}>
            <View style={[styles.ok, justDone.editable === false && { backgroundColor: color.amber }]}><Icon name="check" size={10} tint={color.bg} strokeWidth={3.5} /></View>
            <T v="small" style={{ flex: 1 }} numberOfLines={2}>
              {justDone.label} · <T v="small" style={{ color: color.chalk }}>{justDone.value}</T>
            </T>
            {justDone.editable === false ? null : (
              <>
                {onUndoJustDone ? (
                  <Press onPress={onUndoJustDone} accessibilityLabel={`Undo ${justDone.label}`} style={styles.edit}>
                    <T v="small" style={{ color: color.chalk, fontSize: 12 }}>Undo</T>
                  </Press>
                ) : null}
                <Press onPress={onEditJustDone} accessibilityLabel={`Edit ${justDone.label}, ${justDone.value}`} style={styles.edit}>
                  <T v="small" style={{ color: color.chalk, fontSize: 12 }}>Edit</T>
                </Press>
              </>
            )}
          </Animated.View>
        ) : null}
        <Animated.View key={`${next.name}|${next.warmup ? 'w' : ''}${next.setNumber}`} entering={FadeIn.duration(220)}>
          <T v="eyebrow" style={{ color: next.warmup ? color.amber : color.ember }}>Up next · {next.warmup ? `Warm-up ${next.setNumber} of ${next.setCount}` : next.isNew ? 'New exercise' : `Set ${next.setNumber} of ${next.setCount}`}</T>
          <T v="title" style={{ fontSize: 24, lineHeight: 29, marginTop: 4 }} numberOfLines={1} adjustsFontSizeToFit>{next.name}</T>
          <T v="small" style={{ marginTop: 2, color: color.text }}>
            {next.isNew && !next.warmup ? `Set 1 of ${next.setCount} · ` : ''}
            <T v="small">{next.aim}</T>
          </T>
          {next.cue ? <T v="small" style={{ marginTop: 4 }} numberOfLines={2}>{next.cue}</T> : null}
        </Animated.View>
        {weightEmpty ? (
          <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} style={styles.chip}>
            <T v="small" style={{ color: color.amber, fontSize: 12 }}>First time. Pick a starting weight.</T>
          </Animated.View>
        ) : null}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Mini
            label="Weight"
            value={weightEmpty ? '—' : weight === 0 ? 'BW' : weight}
            unit={weightEmpty || weight !== 0 ? unitLabel : 'bodyweight'}
            empty={weightEmpty}
            onLess={lessWeight}
            onMore={moreWeight}
          />
          <Mini label={next.repsLabel} value={reps} unit={next.aimShort} onLess={() => onReps(Math.max(1, reps - 1))} onMore={() => onReps(reps + 1)} />
        </View>
      </Animated.View>

      {/* Same component, size and place as the set screen's Log button. */}
      <Button
        label={weightEmpty ? 'Pick a weight first' : `Log ${setWord.toLowerCase()} ${next.setNumber} of ${next.setCount} · ${weightText} × ${reps}`}
        disabled={weightEmpty}
        onPress={onLog}
        icon={weightEmpty ? undefined : <Icon name="check" size={18} tint="#140600" strokeWidth={2.4} />}
      />
    </Animated.View>
  )
}

/** The 3D demo inside the ring. Memoised so the timer never redraws it; fades in once its first frame is drawn. */
const Stage = memo(function Stage({ exercise, playing, fallback }: { exercise: Pick<Exercise, 'slug'>; playing: boolean; fallback: string }) {
  const opacity = useSharedValue(0)
  useEffect(() => {
    opacity.value = 0
  }, [exercise.slug, opacity])
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))
  const visual = hasVisual(exercise)
  return (
    <View style={styles.stage}>
      {visual ? (
        <Animated.View style={[{ width: '100%', alignItems: 'center' }, style]}>
          <ExerciseVisual key={exercise.slug} exercise={exercise} height={SIZE - 36} playing={playing} onReady={() => (opacity.value = withTiming(1, { duration: 260 }))} />
        </Animated.View>
      ) : (
        <T v="number" style={{ fontSize: 36, lineHeight: 40, color: color.muted }}>{fallback}</T>
      )}
    </View>
  )
})

/** The draining ring. A new rest refills it smoothly instead of snapping back to full. */
function Ring({ endsAt, total }: { endsAt: number | null; total: number }) {
  const remaining = useRemaining(endsAt)
  const progress = useSharedValue(endsAt ? Math.min(1, Math.max(0, endsAt - Date.now()) / (total * 1000)) : 0)
  const seen = useRef<number | null>(null)

  useEffect(() => {
    if (endsAt == null) return
    const left = Math.max(0, endsAt - Date.now())
    const target = Math.min(1, left / (total * 1000))
    const refill = seen.current !== null && target > progress.value + 0.02
    seen.current = endsAt
    if (refill && left > REFILL_MS) {
      const after = left - REFILL_MS
      progress.value = withSequence(
        withTiming(Math.min(1, after / (total * 1000)), { duration: REFILL_MS, easing: Easing.out(Easing.cubic) }),
        withTiming(0, { duration: after, easing: Easing.linear }),
      )
    } else {
      progress.value = target
      progress.value = withTiming(0, { duration: left, easing: Easing.linear })
    }
  }, [endsAt, total, progress])

  const ring = useAnimatedProps(() => ({ strokeDashoffset: C * (1 - progress.value) }))
  const calm = endsAt != null && Math.ceil(remaining / 1000) > GET_SET
  return (
    <Svg width={SIZE} height={SIZE} style={{ position: 'absolute', top: 0, left: 0 }} pointerEvents="none">
      <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={color.line} strokeWidth={STROKE} fill="none" />
      <ACircle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={calm ? color.ember : color.chalk} strokeWidth={STROKE} fill="none" strokeLinecap="round" strokeDasharray={`${C} ${C}`} animatedProps={ring} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
    </Svg>
  )
}

/** The time and its label. The only part of the rest screen that redraws as the seconds pass. */
function Clock({ endsAt, onAdd }: { endsAt: number | null; onAdd: () => void }) {
  const remaining = useRemaining(endsAt)
  const over = endsAt != null && remaining <= 0
  const secs = Math.ceil(remaining / 1000)
  const getSet = !over && secs <= GET_SET

  // Light ticks at 3, 2, 1 and a firm one at zero, so you can feel it with the phone in a pocket.
  const lastTick = useRef<number | null>(null)
  useEffect(() => {
    if (endsAt == null) {
      lastTick.current = null
      return
    }
    if (lastTick.current === secs) return
    const first = lastTick.current === null
    lastTick.current = secs
    if (first) return
    if (secs === 0) tap('success')
    else if (secs > 0 && secs <= 3) tap('light')
  }, [secs, endsAt])

  const accent = over || getSet ? color.chalk : color.ember
  return (
    <>
      <T v="eyebrow" style={{ color: accent, marginTop: space.md }}>{over ? `Rest's up · ${clock(remaining)} over` : getSet ? 'Get set' : 'Rest'}</T>
      <View style={styles.timeRow}>
        <T v="number" style={{ fontSize: 52, lineHeight: 58 }} accessibilityLabel={over ? `Rest is over by ${clock(remaining)}` : `${clock(remaining)} of rest left`}>
          {over ? '+' : ''}{clock(remaining)}
        </T>
        <Press onPress={onAdd} accessibilityLabel="Add 15 seconds of rest" style={styles.add}><T v="small" style={{ color: color.text }}>+15s</T></Press>
      </View>
    </>
  )
}

/** Rest still counting while you're on the set screen. Tap to go back to it. */
export function RestPill({ endsAt, onPress }: { endsAt: number; onPress: () => void }) {
  const remaining = useRemaining(endsAt)
  const over = remaining <= 0
  return (
    <Press onPress={onPress} accessibilityLabel={over ? `Rest is over by ${clock(remaining)}. Open rest.` : `${clock(remaining)} of rest left. Open rest.`} style={[styles.pill, over && { backgroundColor: color.raised, borderColor: color.lineStrong }]}>
      <View style={[styles.dot, over && { backgroundColor: color.chalk }]} />
      <T v="numberSmall" style={{ fontSize: 13, color: over ? color.chalk : color.ember }}>{over ? `+${clock(remaining)}` : `Rest ${clock(remaining)}`}</T>
    </Press>
  )
}

function Mini({ label, value, unit, empty, onLess, onMore }: { label: string; value: number | string; unit: string; empty?: boolean; onLess: () => void; onMore: () => void }) {
  const holdLess = useHoldRepeat(onLess)
  const holdMore = useHoldRepeat(onMore)
  return (
    <View style={[styles.mini, empty && styles.miniEmpty]}>
      <T v="eyebrow" style={{ fontSize: 10, textAlign: 'center' }}>{label}</T>
      <View style={styles.miniRow}>
        <Press onPress={onLess} {...holdLess} accessibilityLabel={`Less ${label}. Hold to keep going.`} style={styles.miniBtn}><Icon name="minus" size={16} /></Press>
        <View style={{ flex: 1, alignItems: 'center', overflow: 'hidden' }}>
          {/* Each new value rolls in, whether you tapped it or it changed because you logged a set. */}
          <Animated.View key={String(value)} entering={FadeInDown.duration(160)}>
            <T v="number" numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 26, lineHeight: 30, letterSpacing: -1, color: empty ? color.amber : color.chalk }}>{value}</T>
          </Animated.View>
          <T v="small" numberOfLines={1} style={{ fontSize: 11, lineHeight: 13, marginTop: -2 }}>{unit}</T>
        </View>
        <Press onPress={onMore} {...holdMore} accessibilityLabel={`More ${label}. Hold to keep going.`} style={styles.miniBtn}><Icon name="plus" size={16} /></Press>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  hint: { marginTop: space.sm, paddingHorizontal: space.lg, paddingVertical: 6 },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: color.bg, paddingHorizontal: space.xl, gap: space.md, zIndex: 10 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 44 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 40, paddingLeft: 8, paddingRight: 14, borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  count: { height: 32, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, alignItems: 'center', justifyContent: 'center' },
  clock: { alignItems: 'center', marginTop: space.sm },
  stage: { position: 'absolute', top: (SIZE - STAGE) / 2, left: (SIZE - STAGE) / 2, width: STAGE, height: STAGE, borderRadius: STAGE / 2, overflow: 'hidden', backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  tag: { position: 'absolute', top: SIZE - 14, maxWidth: SIZE + 40, paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: color.bg, borderWidth: 1, borderColor: color.lineStrong },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  add: { height: 32, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: color.surface, borderRadius: radius.lg, padding: space.lg, gap: space.md, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  justDone: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  ok: { width: 16, height: 16, borderRadius: 8, backgroundColor: color.sage, alignItems: 'center', justifyContent: 'center' },
  edit: { paddingHorizontal: 10, height: 26, borderRadius: radius.pill, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  chip: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: color.amberSoft },
  mini: { flex: 1, backgroundColor: color.raised, borderRadius: radius.md, padding: space.sm, borderWidth: 1, borderColor: 'transparent' },
  miniEmpty: { borderColor: color.amber },
  miniRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  miniBtn: { width: 36, height: 36, borderRadius: radius.pill, backgroundColor: color.line, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.emberSoft, borderWidth: 1, borderColor: '#FF5B2455' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.ember },
})
