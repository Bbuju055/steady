import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { Icon } from '../../components/Icon'
import { ExerciseVisual, hasVisual } from '../../components/ExerciseVisual'
import { Hero3D } from '../../components/three/Hero3D'
import { Button, Card, Chip, ErrorState, formatReps, Press, Rise, Screen, Spinner, T } from '../../components/ui'
import { FromClaude } from '../../components/FromClaude'
import { failMessage, NotTodaySheet } from '../../components/NotTodaySheet'
import { LetterEntry, WeekLine } from '../../components/WeekLine'
import { ProCoachCard } from '../../components/ProCoachCard'
import { WeekStrip } from '../../components/WeekStrip'
import { api, type Plan, type Session } from '../../lib/api'
import { displayName } from '../../lib/session-helpers'
import { useHasPro } from '../../lib/pro'
import { useBusyDays } from '../../lib/calendar'
import { catchUpOption, dayWord, skipOption, type Option } from '../../lib/not-today'
import { saveFinishedWorkout } from '../../lib/finish-workout'
import { keys, useMe, usePlanEdit, useToolContext } from '../../lib/queries'
import { dateKey, missedSlots, nextUp, slotState, thisWeekSlots, workoutTime, type Slot } from '../../lib/schedule'
import { color, radius, space } from '../../lib/theme'
import { useWorkout } from '../../lib/workout-store'

/** Missed-day cards set aside with "Not now", so each is offered once. */
const useSetAside = create<{ keys: string[]; add: (key: string) => void }>()(
  persist((set) => ({ keys: [], add: (key) => set((s) => ({ keys: [...s.keys.slice(-30), key] })) }), {
    name: 'steady.missed.v1',
    storage: createJSONStorage(() => AsyncStorage),
  }),
)
const slotKey = (s: Slot<Session>) => `${s.session.id}|${s.weekOf}|${s.carriedFrom ?? ''}`

export default function Today() {
  const router = useRouter()
  const { data, isLoading, error, refetch } = useToolContext()
  const { data: me } = useMe()
  const hasPro = useHasPro()
  const busy = useBusyDays().data
  const edit = usePlanEdit()
  const setAside = useSetAside()
  const [moving, setMoving] = useState<Slot<Session> | null>(null)
  const [saved, setSaved] = useState<Option | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const waiting = useWorkout((s) => !!s.finishLater)
  // The workout open on this phone, so Today offers it back even when the last copy of the plan
  // from the server was saved before it started (no signal since).
  const openHere = useWorkout((s) => (s.workoutId ? s.session : null))
  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(null), 8000)
    return () => clearTimeout(t)
  }, [saved])
  useEffect(() => {
    if (!failed) return
    const t = setTimeout(() => setFailed(null), 8000)
    return () => clearTimeout(t)
  }, [failed])

  if (isLoading) return <Spinner />
  // With a saved copy on the phone, an offline start still shows the plan, with a quiet note.
  if (error && !data) return <Screen><ErrorState message={(error as Error).message} onRetry={refetch} /></Screen>
  if (!data?.activePlan) return <NoPlan onImport={() => router.push('/import')} />

  const plan = data.activePlan
  const workouts = data.recentWorkouts
  const next = data.nextSession
  const now = new Date()
  const rotation = plan.scheduleMode === 'ROTATION'

  const up = rotation ? null : nextUp(plan, workouts, now)
  const todaySlots = rotation ? [] : thisWeekSlots(plan, workouts, now).filter((s) => s.date && dateKey(s.date) === dateKey(now))
  const trainingToday = todaySlots.some((s) => ['today', 'done'].includes(slotState(s, now)))
  // In rotation there are no rest weekdays: the next session is always today's, whenever you train.
  const isRestDay = !rotation && !trainingToday
  const nextIsToday = rotation ? !!next : !!up && slotState(up, now) === 'today'
  const restNote = plan.sessions.find((s) => s.kind === 'REST' && s.note)?.note
  const active: { session: Session } | null = waiting ? null : (data.activeWorkout ?? (openHere ? { session: openHere } : null))
  // A workout counts on the day it started, so one that ran past midnight doesn't make tomorrow "done".
  const doneToday = waiting || workouts.some((w) => { const t = workoutTime(w); return t !== null && dateKey(new Date(t)) === dateKey(now) })
  // Today's own session, already done on an earlier day of this week (a week start that moved
  // carries what was done before it): the day is covered, so it isn't anyone's "day" today.
  const doneEarlier = rotation || doneToday ? undefined : todaySlots.find((s) => slotState(s, now) === 'done')

  const headline = waiting
    ? 'Done for today.'
    : active
      ? 'Back at it.'
      : rotation
        ? doneToday && !nextIsToday ? 'Done for today.' : next ? `${shortName(next.name)} day.` : 'Week done.'
        : nextIsToday && up
          ? `${shortName(up.session.name)} day.`
          : doneToday
            ? 'Done for today.'
            : doneEarlier
              ? `${shortName(doneEarlier.session.name)} already done.`
              : up ? 'Rest day.' : 'Week done.'
  // The card names the same session as the day it shows (up), never a second opinion.
  const nextCard = rotation ? next : (up?.session ?? null)
  const missed = rotation || active ? undefined : missedSlots(plan, workouts, now).find((s) => !setAside.keys.includes(slotKey(s)))
  const fix = missed ? catchUpOption(plan, workouts, missed, now, busy) : null
  const save = (option: Option) => edit.mutate(option.edits, { onSuccess: () => setSaved(option), onError: (e) => setFailed(failMessage(e)) })

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <Screen>
        <Rise i={0}>
          <T v="eyebrow">{dateLine()}</T>
          <T v="display" style={{ marginTop: space.sm }}>
            {headline}
          </T>
          <T v="body" style={{ color: color.muted, marginTop: space.sm }}>
            {plan.name} · Week {plan.currentWeek} of {plan.weeksTotal}
          </T>
          {error ? (
            <Press onPress={() => void refetch()} haptic={null} accessibilityRole="button" accessibilityLabel="No connection. Showing your plan as last saved. Tap to try again." style={{ marginTop: space.sm }}>
              <T v="small" style={{ color: color.amber }}>Offline. Showing your plan as last saved.</T>
            </Press>
          ) : null}
          {hasPro ? (
            <>
              <WeekLine context={data} unit={me?.displayWeightUnit ?? 'LBS'} />
              <LetterEntry context={data} unit={me?.displayWeightUnit ?? 'LBS'} />
            </>
          ) : (
            <ProCoachCard />
          )}
        </Rise>

        <FromClaude i={1} />

        <Rise i={1} style={{ marginTop: space.xl }}>
          <WeekStrip plan={plan} workouts={workouts} onPress={(s) => s.kind === 'TRAINING' && router.push(`/session/${s.id}`)} />
        </Rise>

        {missed ? (
          <Rise i={2} style={{ marginTop: space.xl }}>
            <MissedCard
              slot={missed}
              fix={fix}
              when={dayWord(missed.date as Date, now, plan.weekStartsOn)}
              onFix={() => fix && save(fix)}
              onLetGo={() => save(skipOption({ plan, workouts, now, busy }, missed))}
              onPick={() => setMoving(missed)}
              onLater={() => setAside.add(slotKey(missed))}
            />
          </Rise>
        ) : null}

        {waiting ? (
          <Rise i={2} style={{ marginTop: space.xl }}>
            <WaitingCard />
          </Rise>
        ) : active ? (
          <Rise i={2} style={{ marginTop: space.xl }}>
            <Card glow>
              <T v="eyebrow" style={{ color: color.ember }}>In progress</T>
              <SessionName name={active.session.name} />
              <Button label="Resume workout" style={{ marginTop: space.xl }} onPress={() => router.push(`/workout/${active.session.id}`)} icon={<Icon name="play" size={16} tint="#140600" />} />
            </Card>
          </Rise>
        ) : nextCard ? (
          <Rise i={2} style={{ marginTop: space.xl }}>
            <NextSessionCard
              session={nextCard}
              day={up?.date ? dayWord(up.date, now, plan.weekStartsOn) : null}
              today={nextIsToday}
              moved={!!up?.moved}
              onMove={up ? () => setMoving(up) : undefined}
              onOpen={() => router.push(`/session/${nextCard.id}`)}
              onStart={() => router.push(`/workout/${nextCard.id}`)}
            />
          </Rise>
        ) : null}

        {(isRestDay || doneEarlier) && !active ? (
          <Rise i={3} style={{ marginTop: space.lg }}>
            <Card>
              <T v="heading">Recovery is training too</T>
              <T v="body" style={{ color: color.muted, marginTop: space.sm }}>
                {restNote ?? 'Walk, stretch, eat your protein, sleep well.'}
              </T>
            </Card>
          </Rise>
        ) : null}

        <DailyTargets plan={plan} />
        <NotTodaySheet plan={plan} workouts={workouts} slot={moving} onClose={() => setMoving(null)} onSaved={(o) => { setFailed(null); setSaved(o) }} onFailed={(m) => { setSaved(null); setFailed(m) }} />
      </Screen>
      {saved ? (
        <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} style={styles.undoBar}>
          <T v="small" style={{ flex: 1, color: color.chalk }} numberOfLines={2}>{saved.done}</T>
          <Press
            onPress={() => {
              edit.mutate(saved.undo, { onError: (e) => setFailed(failMessage(e)) })
              setSaved(null)
            }}
            accessibilityRole="button"
            accessibilityLabel="Undo"
            style={styles.undo}
          >
            <T v="bodyStrong" style={{ color: color.ember, fontSize: 14 }}>Undo</T>
          </Press>
        </Animated.View>
      ) : failed ? (
        <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} style={styles.undoBar}>
          <T v="small" style={{ flex: 1, color: color.amber }} numberOfLines={3}>{failed}</T>
          <Press onPress={() => setFailed(null)} accessibilityLabel="Dismiss" style={styles.undo}>
            <Icon name="close" size={14} tint={color.faint} />
          </Press>
        </Animated.View>
      ) : null}
    </View>
  )
}

function MissedCard({ slot, fix, when, onFix, onLetGo, onPick, onLater }: { slot: Slot<Session>; fix: Option | null; when: string; onFix: () => void; onLetGo: () => void; onPick: () => void; onLater: () => void }) {
  const name = shortName(slot.session.name)
  return (
    <Card style={{ borderColor: '#F4C15D44' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <T v="eyebrow" style={{ color: color.amber, flex: 1 }}>Missed {when}</T>
        <Press onPress={onLater} accessibilityLabel="Not now" style={{ padding: 4 }}>
          <Icon name="close" size={14} tint={color.faint} />
        </Press>
      </View>
      <T v="heading" style={{ marginTop: space.sm }}>{name} didn’t happen.</T>
      <T v="body" style={{ color: color.muted, marginTop: space.xs }}>
        {fix ? `${cap(fix.label.replace(/^Do it /, ''))} is a rest day${fix.note ? ' and your calendar looks open' : ''}. Fit it in there?` : 'There’s no free day for it this week. Let it go, or pick a day.'}
      </T>
      {fix?.warnings[0] ? <T v="small" style={{ color: color.amber, marginTop: space.xs }}>{fix.warnings[0]}</T> : null}
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.lg }}>
        {fix ? <Button label={fix.label} onPress={onFix} style={{ flex: 1 }} /> : <Button label="Pick a day" onPress={onPick} style={{ flex: 1 }} />}
        <Button label="Let it go" kind="secondary" onPress={onLetGo} style={{ flex: 1 }} />
      </View>
      {fix ? (
        <Press onPress={onPick} style={{ alignSelf: 'center', marginTop: space.md }} accessibilityRole="button">
          <T v="small">Another day</T>
        </Press>
      ) : null}
    </Card>
  )
}

/** The workout that finished with no signal: safe on the phone, saved as soon as it can be. */
function WaitingCard() {
  const qc = useQueryClient()
  const name = useWorkout((s) => s.session?.name ?? 'Your workout')
  const sets = useWorkout((s) => Object.values(s.sets).reduce((n, l) => n + l.filter((x) => x.status === 'done').length, 0))
  const lastError = useWorkout((s) => s.finishLater?.lastError)
  const [trying, setTrying] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const tryNow = async () => {
    const req = useWorkout.getState().finishLater
    if (!req) return
    setTrying(true)
    setNote(null)
    const result = await saveFinishedWorkout(req)
    setTrying(false)
    if (result.ok) {
      await qc.invalidateQueries({ queryKey: keys.context })
      void qc.invalidateQueries({ queryKey: ['progress'] })
      void qc.invalidateQueries({ queryKey: ['history'] })
      return
    }
    setNote(result.offline ? 'Still no connection. It will save on its own.' : result.message)
  }
  return (
    <Card>
      <T v="eyebrow" style={{ color: color.sage }}>Done · saved on this phone</T>
      <SessionName name={name} />
      <T v="body" style={{ color: color.muted, marginTop: space.xs }}>
        {sets} {sets === 1 ? 'set' : 'sets'} logged. It goes to your account on its own as soon as you’re back online.
      </T>
      {note ?? lastError ? <T v="small" style={{ color: color.amber, marginTop: space.sm }}>{note ?? lastError}</T> : null}
      <Button label="Try now" kind="secondary" loading={trying} onPress={() => void tryNow()} style={{ marginTop: space.lg }} />
    </Card>
  )
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function NextSessionCard({ session, day, today, moved, onOpen, onStart, onMove }: { session: Session; day: string | null; today: boolean; moved: boolean; onOpen: () => void; onStart: () => void; onMove?: () => void }) {
  const lead = session.exercises[0]
  return (
    <Card glow={today} style={{ padding: 0, overflow: 'hidden' }}>
      <Press onPress={onOpen} haptic={null} style={{ padding: space.xl, paddingBottom: space.lg }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1, paddingRight: space.md }}>
            <T v="eyebrow" style={{ color: today ? color.ember : color.muted }}>
              {today ? 'Today' : day ? `Next · ${cap(day)}` : 'Next'}{moved ? ' · moved' : ''}
            </T>
            <SessionName name={session.name} />
            {session.subtitle ? <T v="body" style={{ color: color.muted, marginTop: 4 }}>{session.subtitle}</T> : null}
            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.lg, flexWrap: 'wrap' }}>
              <Chip label={`${session.estimatedMinutes} min`} />
              <Chip label={`${session.exercises.length} exercises`} />
              <Chip label={`${session.exercises.reduce((n, e) => n + e.sets, 0)} sets`} />
            </View>
          </View>
          {lead && hasVisual(lead.exercise) ? (
            <View style={styles.figureWell}>
              <ExerciseVisual exercise={lead.exercise} height={110} />
            </View>
          ) : null}
        </View>
      </Press>
      {/* The way in comes first, so it's never under the tab bar; the preview follows. */}
      <View style={{ paddingHorizontal: space.xl, paddingBottom: space.xl }}>
        <Button label={today ? 'Start workout' : 'Start early'} onPress={onStart} icon={<Icon name="play" size={16} tint="#140600" />} />
      </View>
      <Press onPress={onOpen} haptic={null} accessibilityLabel={`See all of ${session.name}`} style={{ paddingHorizontal: space.xl, paddingBottom: onMove ? 0 : space.xl }}>
        <View style={{ gap: 10 }}>
          {session.exercises.slice(0, 4).map((e, i) => (
            <View key={e.id} style={styles.previewRow}>
              <T v="numberSmall" style={{ color: color.faint, width: 22 }}>{String(i + 1).padStart(2, '0')}</T>
              <T v="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>{displayName(e)}</T>
              <T v="small">{e.sets} × {formatReps(e)}</T>
            </View>
          ))}
          {session.exercises.length > 4 ? <T v="small" style={{ marginLeft: 22 + space.md }}>+ {session.exercises.length - 4} more</T> : null}
        </View>
      </Press>
      {onMove ? (
        <View style={{ paddingHorizontal: space.xl, paddingBottom: space.lg }}>
          <Press onPress={onMove} accessibilityLabel={today ? `Not today: move or skip ${session.name}` : `Move ${session.name} to another day`} style={styles.moveLink}>
            <Icon name="calendar" size={14} tint={color.muted} />
            <T v="small">{today ? 'Not today?' : 'Move to another day'}</T>
          </Press>
        </View>
      ) : null}
    </Card>
  )
}

function DailyTargets({ plan }: { plan: Plan }) {
  const targets = plan.guidance?.dailyTargets ?? []
  if (!targets.length) return null
  return (
    <Rise i={4} style={{ marginTop: space.xxl }}>
      <T v="eyebrow">Every day</T>
      <View style={styles.targets}>
        {targets.map((t) => (
          <View key={t.label} style={styles.target}>
            <T v="heading" numberOfLines={2}>{t.value ?? '•'}</T>
            <T v="small" numberOfLines={2} style={{ marginTop: 4 }}>{describe(t.label, t.value)}</T>
          </View>
        ))}
      </View>
    </Rise>
  )
}

function NoPlan({ onImport }: { onImport: () => void }) {
  const router = useRouter()
  const [sampleBusy, setSampleBusy] = useState(false)
  const [sampleError, setSampleError] = useState<string | null>(null)

  // No file to hand: open a built-in plan in the same
  // review screen an import lands on, so the whole flow can be tried.
  async function trySample() {
    setSampleBusy(true)
    setSampleError(null)
    try {
      const view = await api.createSampleImport()
      router.push(`/import/${view.id}`)
    } catch (e) {
      setSampleError((e as Error).message)
    } finally {
      setSampleBusy(false)
    }
  }

  return (
    <Screen>
      <Rise i={0}>
        <T v="eyebrow">Steady</T>
      </Rise>
      {/* A plan built in Claude before the first import waits here. */}
      <FromClaude i={1} />
      <Hero3D height={280} />
      <Rise i={1}>
        <T v="display">Your plan,{'\n'}gym-ready.</T>
        <T v="body" style={{ color: color.muted, marginTop: space.md }}>
          Upload the program you already follow, from a coach, a doc or a PDF. Steady reads it and builds every session with demos, rest timers and progression.
        </T>
      </Rise>
      <Rise i={2} style={{ marginTop: space.xl, gap: space.md }}>
        {[
          ['Upload', 'A .docx, PDF, photos or pasted text'],
          ['Review', 'Check the days and exercises it found'],
          ['Train', 'Every set, rest and cue on one screen'],
        ].map(([title, text], i) => (
          <View key={title} style={styles.step}>
            <View style={styles.stepNum}><T v="numberSmall" style={{ color: color.ember }}>{i + 1}</T></View>
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">{title}</T>
              <T v="small">{text}</T>
            </View>
          </View>
        ))}
        <Button label="Import my plan" style={{ marginTop: space.md }} onPress={onImport} icon={<Icon name="upload" size={18} tint="#140600" />} />
        <Press onPress={trySample} disabled={sampleBusy} style={{ alignSelf: 'center', padding: space.sm }} accessibilityRole="button">
          <T v="small">
            No plan file?{' '}
            <T v="small" style={{ color: color.chalk }}>{sampleBusy ? 'Opening the sample…' : 'Try a sample plan'}</T>
          </T>
        </Press>
        {sampleError ? <T v="small" style={{ color: color.danger, textAlign: 'center' }}>{sampleError}</T> : null}
      </Rise>
    </Screen>
  )
}

function dateLine(d = new Date()) {
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
}

function SessionName({ name }: { name: string }) {
  const head = shortName(name)
  const rest = name
    .replace(/^day\s*\d+\s*[:—–-]?\s*/i, '')
    .slice(head.length)
    .replace(/^[\s:—–-]+/, '')
    .replace(/^\((.*)\)$/, '$1')
    .trim()
  return (
    <>
      <T v="title" style={{ marginTop: space.sm }} numberOfLines={2}>{head || name}</T>
      {rest ? <T v="bodyStrong" style={{ color: color.muted, marginTop: 2 }} numberOfLines={2}>{rest}</T> : null}
    </>
  )
}

function shortName(name: string) {
  const clean = name.replace(/^day\s*\d+\s*[:—-]?\s*/i, '')
  return clean.split(/[:(—]/)[0].trim()
}

function describe(label: string, value: string | null) {
  if (!value) return label
  const rest = label.replace(value, '').replace(/^[\s,–-]+/, '').trim()
  return rest || label
}

const styles = StyleSheet.create({
  undoBar: { position: 'absolute', left: space.lg, right: space.lg, bottom: 104, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg, paddingRight: space.sm, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  undo: { paddingHorizontal: space.md, paddingVertical: space.sm },
  moveLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: space.md, paddingVertical: space.xs },
  figureWell: { width: 110, height: 110, borderRadius: radius.md, backgroundColor: color.bg, overflow: 'hidden' },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  targets: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.md },
  target: { width: '47%', flexGrow: 1, backgroundColor: color.surface, borderRadius: radius.md, padding: space.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  stepNum: { width: 36, height: 36, borderRadius: radius.pill, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center' },
})
