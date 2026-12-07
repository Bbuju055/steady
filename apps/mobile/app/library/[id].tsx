import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { ScrollView, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Sheet } from '../../components/edit'
import { ExerciseVisual, hasVisual } from '../../components/ExerciseVisual'
import type { FigureTurn } from '../../components/figure3d/Figure3D'
import { Icon } from '../../components/Icon'
import { LibraryThumb } from '../../components/LibraryThumb'
import { Sparkline } from '../../components/Sparkline'
import { TopBar } from '../../components/TopBar'
import { WatchButton } from '../../components/WatchButton'
import { Button, ErrorState, Press, Screen, Spinner, T, tap } from '../../components/ui'
import { api, isCustom, type Exercise } from '../../lib/api'
import { capitalize, PATTERN_LABEL, planDays, similar } from '../../lib/library'
import { bestEver, liftSessions } from '../../lib/lift-stats'
import { keys, useExerciseHistory, useLibrary, useMe, usePlanEdit, useToolContext, useUndoPlanEdit } from '../../lib/queries'
import { color, font, radius, space } from '../../lib/theme'

/** One exercise from the library: the live 3D demo, cues, your numbers, similar lifts. */
export default function LibraryExercise() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const library = useLibrary()
  const plan = useToolContext().data?.activePlan
  const exercise = library.data?.find((e) => e.id === id)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(false)
  const [added, setAdded] = useState<string | null>(null)
  const [watchError, setWatchError] = useState<string | null>(null)
  const edit = usePlanEdit()
  const undo = useUndoPlanEdit()

  const days = useMemo(() => planDays(plan), [plan])
  const usedOn = days.filter((d) => d.exerciseIds.includes(id ?? ''))
  const mine = exercise ? isCustom(exercise) : false

  if (library.isLoading) return <Spinner />
  if (library.error || !exercise) {
    return (
      <Screen bar={<TopBar />}>
        <ErrorState message={library.error ? (library.error as Error).message : 'This exercise is no longer in your library.'} onRetry={library.error ? () => void library.refetch() : undefined} />
      </Screen>
    )
  }

  const addTo = (sessionId: string, label: string) => {
    setAdding(false)
    edit.mutate([{ type: 'exercise.add', sessionId, exerciseId: exercise.id, sets: 3, repsMin: 8, repsMax: 12, restSeconds: 90 }], {
      onSuccess: () => {
        tap('success')
        setAdded(label)
        setTimeout(() => setAdded((cur) => (cur === label ? null : cur)), 8000)
      },
    })
  }

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <Screen
        bottomInset={110}
        bar={
          <TopBar
            right={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <WatchButton lift={{ exerciseId: exercise.id, name: exercise.name }} onError={setWatchError} />
                {mine ? <Press onPress={() => setEditing(true)} accessibilityLabel={`Edit ${exercise.name}`} style={{ padding: space.sm }}><T v="bodyStrong" style={{ color: color.ember }}>Edit</T></Press> : null}
              </View>
            }
          />
        }
      >
        {watchError ? <T v="small" style={{ color: color.danger, marginBottom: space.md }}>{watchError}</T> : null}
        <Stage exercise={exercise} />

        <T v="title" style={{ marginTop: space.lg }}>{exercise.name}</T>
        <T v="small" style={{ marginTop: 2 }}>
          {[exercise.movementPattern ? PATTERN_LABEL[exercise.movementPattern] : null, mine ? 'Your exercise' : null].filter(Boolean).join(' · ')}
        </T>
        <View style={styles.tags}>
          {exercise.muscleGroups.map((m) => (
            <View key={m} style={styles.tag}><T v="small" style={{ color: color.chalk, fontSize: 12 }}>{capitalize(m)}</T></View>
          ))}
          {(exercise.equipment.length ? exercise.equipment : ['bodyweight']).map((q) => (
            <View key={q} style={[styles.tag, styles.tagOutline]}><T v="small" style={{ fontSize: 12 }}>{capitalize(q)}</T></View>
          ))}
        </View>

        {usedOn.length ? (
          <View style={styles.inPlan}>
            <View style={styles.dot} />
            <T v="small" style={{ color: color.text, flex: 1 }}>
              In your plan on {usedOn.map((d, i) => `${i ? (i === usedOn.length - 1 ? ' and ' : ', ') : ''}${d.day}`).join('')}
              {usedOn.length === 1 ? `, ${usedOn[0].name}` : ''}
            </T>
          </View>
        ) : null}

        {exercise.focusCues.length ? (
          <>
            <Heading label="How to do it" />
            <View style={{ gap: space.md }}>
              {exercise.focusCues.map((cue, i) => (
                <View key={i} style={styles.cue}>
                  <T style={styles.cueNum}>{String(i + 1).padStart(2, '0')}</T>
                  <T v="body" style={{ flex: 1, color: color.text }}>{cue}</T>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {exercise.rationale ? (
          <>
            <Heading label="Why it works" />
            <T v="body" style={{ color: color.muted }}>{exercise.rationale}</T>
          </>
        ) : null}

        <Numbers exercise={exercise} onHistory={() => router.push({ pathname: '/exercise/[id]', params: { id: exercise.id, name: exercise.name } })} />

        <Similar exercise={exercise} all={library.data ?? []} onOpen={(e) => router.push({ pathname: '/library/[id]', params: { id: e.id } })} />
      </Screen>

      {plan && days.length ? (
        <View style={[styles.dock, { paddingBottom: insets.bottom + space.md }]}>
          {added ? (
            <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(160)} style={styles.added}>
              <Icon name="check" size={18} tint={color.sage} />
              <T v="bodyStrong" style={{ flex: 1, fontSize: 14 }} numberOfLines={1}>Added to {added}</T>
              <Press onPress={() => { setAdded(null); undo.mutate() }} accessibilityLabel="Undo" style={{ paddingHorizontal: space.sm, paddingVertical: space.xs }}>
                <T v="bodyStrong" style={{ color: color.ember, fontSize: 14 }}>Undo</T>
              </Press>
            </Animated.View>
          ) : (
            <Button
              label={usedOn.length ? 'Add to another day' : 'Add to a day'}
              kind="secondary"
              loading={edit.isPending}
              icon={<Icon name="plus" size={18} tint={color.ember} />}
              onPress={() => setAdding(true)}
            />
          )}
        </View>
      ) : null}

      <Sheet open={adding} onClose={() => setAdding(false)} title={`Add ${exercise.name}`}>
        <T v="small" style={{ marginBottom: space.md }}>It goes at the end of that day with 3 sets of 8 to 12. Change it any time in Edit on that day.</T>
        <View style={{ gap: space.sm }}>
          {days.map((d) => {
            const already = d.exerciseIds.includes(exercise.id)
            return (
              <Press key={d.sessionId} disabled={already} onPress={() => addTo(d.sessionId, `${d.day}, ${d.name}`)} style={[styles.dayRow, already && { opacity: 0.5 }]} accessibilityLabel={`${d.day}, ${d.name}${already ? ', already in it' : ''}`}>
                <T v="eyebrow" style={{ width: 92 }} numberOfLines={1}>{d.day}</T>
                <T v="bodyStrong" style={{ flex: 1, fontSize: 14 }} numberOfLines={1}>{d.name}</T>
                {already ? <T v="small" style={{ fontSize: 12 }}>Already in it</T> : <Icon name="plus" size={16} tint={color.muted} />}
              </Press>
            )
          })}
        </View>
      </Sheet>

      {mine ? <EditSheet open={editing} exercise={exercise} onClose={() => setEditing(false)} /> : null}
    </View>
  )
}

/** The live figure, which turns with a sideways drag. Without a demo, says so plainly. */
function Stage({ exercise }: { exercise: Exercise }) {
  const turn = useRef<FigureTurn>({ angle: 0, velocity: 0, dragging: false }).current
  const start = useRef(0)
  const [hint, setHint] = useState(true)
  const { width } = useWindowDimensions()
  if (!hasVisual(exercise)) {
    return (
      <View style={[styles.stage, styles.noDemo]}>
        <T v="bodyStrong">No 3D demo yet</T>
        <T v="small" style={{ textAlign: 'center', marginTop: 4, maxWidth: 260 }}>
          {isCustom(exercise) ? 'One is drafted for review. It appears here once it matches the movement.' : 'It is on the list. Until then, the cues below are the guide.'}
        </T>
      </View>
    )
  }
  const pan = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-8, 8])
    .failOffsetY([-12, 12])
    .onBegin(() => {
      turn.dragging = true
      turn.velocity = 0
      start.current = turn.angle
    })
    .onUpdate((e) => {
      turn.angle = start.current - (e.translationX / width) * Math.PI * 1.4
      if (hint) setHint(false)
    })
    .onFinalize((e) => {
      turn.dragging = false
      turn.velocity = -(e.velocityX / width) * Math.PI * 1.4
    })
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.stage} accessibilityHint="Drag sideways to turn the figure">
        <ExerciseVisual exercise={exercise} height={320} turn={turn} />
        {hint ? (
          <Animated.View exiting={FadeOut.duration(400)} style={styles.hint} pointerEvents="none">
            <Icon name="swap" size={12} tint={color.muted} />
            <T v="small" style={{ fontSize: 11 }}>Drag to turn</T>
          </Animated.View>
        ) : null}
      </View>
    </GestureDetector>
  )
}

function Heading({ label, action }: { label: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.heading}>
      <View style={styles.rule} />
      <T v="heading" style={{ flex: 1, fontSize: 17 }}>{label}</T>
      {action ? (
        <Press onPress={action.onPress} accessibilityLabel={action.label} style={{ paddingVertical: space.xs, paddingLeft: space.md }}>
          <T v="small">{action.label} ›</T>
        </Press>
      ) : null}
    </View>
  )
}

function Numbers({ exercise, onHistory }: { exercise: Exercise; onHistory: () => void }) {
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const u = kg ? 'kg' : 'lb'
  const history = useExerciseHistory([exercise.id])
  const { width } = useWindowDimensions()
  const sessions = useMemo(() => liftSessions(history.data?.[exercise.id] ?? [], kg), [history.data, exercise.id, kg])
  const latest = sessions.at(-1)
  if (!latest) return null
  const best = bestEver(sessions)
  const loaded = sessions.some((s) => s.weight > 0)
  const trend = sessions.map((s) => s.best.e1rm ?? s.weight)
  return (
    <>
      <Heading label="Your numbers" action={{ label: 'History', onPress: onHistory }} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Stat value={loaded ? `${latest.weight}` : `${latest.sets.map((s) => s.reps).join('/')}`} unit={loaded ? u : 'reps'} label={loaded ? 'working weight' : 'last session'} />
        {best && loaded ? <Stat value={`${best.weight} × ${best.reps}`} label="best set" /> : null}
        <Stat value={`${sessions.length}`} label={sessions.length === 1 ? 'session' : 'sessions'} />
      </View>
      {trend.length >= 2 ? (
        <View style={styles.chart}>
          <Sparkline values={trend} width={width - space.xl * 2 - space.md * 2} height={44} />
          <T v="small" style={{ fontSize: 11.5, marginTop: space.xs }}>{loaded ? 'Estimated 1RM per session' : 'Reps per session'}</T>
        </View>
      ) : null}
    </>
  )
}

function Stat({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <View style={styles.stat}>
      <T numberOfLines={1} adjustsFontSizeToFit style={{ fontFamily: font.monoBold, fontSize: 17, color: color.chalk }}>
        {value}
        {unit ? <T style={{ fontFamily: font.medium, fontSize: 11, color: color.muted }}> {unit}</T> : null}
      </T>
      <T v="small" style={{ fontSize: 11.5 }}>{label}</T>
    </View>
  )
}

function Similar({ exercise, all, onOpen }: { exercise: Exercise; all: Exercise[]; onOpen: (e: Exercise) => void }) {
  const list = similar(exercise, all)
  if (!list.length) return null
  return (
    <>
      <Heading label="Similar" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.md }}>
        {list.map((e) => (
          <Press key={e.id} onPress={() => onOpen(e)} style={{ width: 112 }} accessibilityLabel={e.name}>
            <LibraryThumb exercise={e} size={112} radius={radius.md} />
            <T v="small" numberOfLines={2} style={{ color: color.chalk, fontFamily: font.semibold, fontSize: 12.5, marginTop: 6 }}>{e.name}</T>
          </Press>
        ))}
      </ScrollView>
    </>
  )
}

/** Only for the person's own exercises: name, cues and why. */
function EditSheet({ open, exercise, onClose }: { open: boolean; exercise: Exercise; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(exercise.name)
  const [cues, setCues] = useState<string[]>(() => [...exercise.focusCues, ''].slice(0, 6))
  const [why, setWhy] = useState(exercise.rationale)
  const save = useMutation({
    mutationFn: () => api.updateExercise(exercise.id, { name: name.trim(), rationale: why.trim(), focusCues: cues.map((c) => c.trim()).filter(Boolean) }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['library'] }), qc.invalidateQueries({ queryKey: keys.context })])
      onClose()
    },
  })
  const setCue = (i: number, v: string) =>
    setCues((cur) => {
      const next = [...cur]
      next[i] = v
      // Keep one empty field at the end for the next cue.
      if (i === next.length - 1 && v.trim() && next.length < 6) next.push('')
      return next
    })
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Edit ${exercise.name}`}
      footer={
        <View style={{ gap: space.sm }}>
          {save.error ? <T v="small" style={{ color: color.danger }}>{(save.error as Error).message}</T> : null}
          <Button label="Save" loading={save.isPending} disabled={!name.trim()} onPress={() => save.mutate()} />
        </View>
      }
    >
      <T v="eyebrow" style={styles.label}>Name</T>
      <TextInput value={name} onChangeText={setName} maxLength={80} style={styles.field} placeholderTextColor={color.faint} accessibilityLabel="Name" />
      <T v="eyebrow" style={styles.label}>Cues</T>
      <View style={{ gap: 6 }}>
        {cues.map((c, i) => (
          <TextInput key={i} value={c} onChangeText={(v) => setCue(i, v)} maxLength={160} placeholder={i === cues.length - 1 ? 'Add a cue' : undefined} placeholderTextColor={color.faint} style={styles.field} accessibilityLabel={`Cue ${i + 1}`} />
        ))}
      </View>
      <T v="eyebrow" style={styles.label}>Why it works</T>
      <TextInput value={why} onChangeText={setWhy} maxLength={600} multiline style={[styles.field, { minHeight: 72, textAlignVertical: 'top' }]} placeholderTextColor={color.faint} accessibilityLabel="Why it works" />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  stage: { height: 320, borderRadius: radius.lg, backgroundColor: '#111113', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  noDemo: { alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', borderColor: color.lineStrong, padding: space.xl },
  hint: { position: 'absolute', bottom: space.md, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: '#0A0A0BAA', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.md },
  tag: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: color.raised },
  tagOutline: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  inPlan: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.lg, padding: space.md, borderRadius: 14, backgroundColor: '#1A1210', borderWidth: StyleSheet.hairlineWidth, borderColor: '#FF5B2455' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.ember },
  heading: { flexDirection: 'row', alignItems: 'center', marginTop: space.xxl, marginBottom: space.md },
  rule: { width: 24, height: 3, borderRadius: 2, backgroundColor: color.ember, marginRight: space.md },
  cue: { flexDirection: 'row', gap: space.md, alignItems: 'baseline' },
  cueNum: { fontFamily: font.monoBold, fontSize: 12, color: color.ember, width: 22 },
  stat: { flex: 1, padding: space.md, borderRadius: 14, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  chart: { marginTop: space.sm, padding: space.md, borderRadius: 14, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.xl, paddingTop: space.md, backgroundColor: color.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  added: { flexDirection: 'row', alignItems: 'center', gap: space.md, height: 52, paddingHorizontal: space.lg, borderRadius: radius.md, backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, height: 52, borderRadius: 12, backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  label: { marginTop: space.lg, marginBottom: 6 },
  field: { backgroundColor: color.raised, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong, paddingHorizontal: space.md, paddingVertical: 10, color: color.chalk, fontFamily: font.regular, fontSize: 15 },
})
