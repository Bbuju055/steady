import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated'
import { isCustom, type SessionExercise } from '../lib/api'
import { displayName } from '../lib/session-helpers'
import { color, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { ExerciseVisual, hasVisual } from './ExerciseVisual'
import { Chip, formatReps, formatRest, Press, T } from './ui'

/** One exercise in a session. Tap to open the tutorial: demo, why, two cues, swap. */
export function ExerciseCard({ item, index, superset, swapNote }: { item: SessionExercise; index: number; superset?: string | null; swapNote?: string | null }) {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const e = item.exercise
  const rest = formatRest(item.restSeconds)
  return (
    <Animated.View layout={LinearTransition.springify().damping(20)} style={[styles.card, open && styles.cardOpen]}>
      <Press onPress={() => setOpen(!open)} haptic="light" style={styles.head} accessibilityLabel={`${displayName(item)}, ${item.sets} sets of ${formatReps(item)}`}>
        <T v="numberSmall" style={{ color: color.faint, width: 24 }}>{String(index + 1).padStart(2, '0')}</T>
        <View style={{ flex: 1 }}>
          <T v="bodyStrong">{displayName(item)}</T>
          <T v="small" style={{ marginTop: 2 }}>
            {item.sets} × {formatReps(item)}
            {rest ? ` · ${rest}` : ''}
          </T>
        </View>
        {isCustom(e) ? <Chip label="Custom" /> : null}
        {superset ? <Chip label={`Superset ${superset}`} tone="amber" /> : null}
        <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
          <Icon name="chevron" size={16} tint={color.faint} />
        </View>
      </Press>

      {open ? (
        <Animated.View entering={FadeIn.duration(240)} style={styles.body}>
          {hasVisual(e) ? (
            <View style={styles.demo}>
              <ExerciseVisual exercise={e} height={220} />
            </View>
          ) : isCustom(e) ? (
            <View style={[styles.demo, styles.noDemo]} accessibilityLabel="Custom exercise, no demo yet">
              <View style={styles.emptyRing} />
              <T v="small">Custom exercise · no demo yet</T>
            </View>
          ) : null}
          <T v="body" style={{ color: color.text }}>{e.rationale}</T>
          {e.focusCues.length ? (
            <View style={{ gap: space.sm, marginTop: space.lg }}>
              {e.focusCues.map((cue, i) => (
                <View key={i} style={styles.cue}>
                  <View style={styles.cueNum}><T v="numberSmall" style={{ fontSize: 12, color: color.ember }}>{i + 1}</T></View>
                  <T v="bodyStrong" style={{ flex: 1 }}>{cue}</T>
                </View>
              ))}
            </View>
          ) : null}
          {item.notes ? (
            <View style={styles.note}>
              <T v="eyebrow">From your plan</T>
              <T v="body" style={{ marginTop: 4 }}>{item.notes}</T>
            </View>
          ) : null}
          {item.alternativeExercise || swapNote ? (
            <View style={styles.swap}>
              <Icon name="swap" size={16} tint={color.muted} />
              <T v="small" style={{ flex: 1 }}>
                {item.alternativeExercise ? `Or ${item.alternativeExercise.name}.` : ''}
                {swapNote ? ` ${swapNote}` : ''}
              </T>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap', marginTop: space.lg }}>
            {e.muscleGroups.slice(0, 4).map((m) => <Chip key={m} label={m} />)}
          </View>
          <Press onPress={() => router.push({ pathname: '/library/[id]', params: { id: e.id } })} accessibilityLabel={`More about ${e.name}`} style={styles.more}>
            <T v="small" style={{ color: color.chalk, flex: 1 }}>More about this exercise</T>
            <Icon name="chevron" size={14} tint={color.faint} />
          </Press>
        </Animated.View>
      ) : null}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  card: { backgroundColor: color.surface, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, overflow: 'hidden' },
  cardOpen: { borderColor: color.lineStrong },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xl },
  noDemo: { paddingVertical: space.xl, gap: space.md },
  emptyRing: { width: 72, height: 72, borderRadius: 36, borderWidth: 2, borderStyle: 'dashed', borderColor: color.lineStrong },
  demo: { alignItems: 'center', backgroundColor: color.bg, borderRadius: radius.md, marginBottom: space.lg, paddingVertical: space.sm },
  cue: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  cueNum: { width: 24, height: 24, borderRadius: 12, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center' },
  note: { marginTop: space.lg, padding: space.md, borderRadius: radius.sm, backgroundColor: color.raised },
  swap: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', marginTop: space.md },
  more: { flexDirection: 'row', alignItems: 'center', marginTop: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
})
