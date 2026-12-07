import { useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, ScrollView, StyleSheet, View } from 'react-native'
import Animated, { Easing, FadeIn, FadeInRight, FadeOutLeft, useAnimatedProps, useSharedValue, withTiming, ZoomIn } from 'react-native-reanimated'
import Svg, { Circle } from 'react-native-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { NumberRow, Sheet } from '../../components/edit'
import { Icon } from '../../components/Icon'
import { ExerciseVisual, hasVisual } from '../../components/ExerciseVisual'
import { RestPill, RestTimer, type RestJustDone, type RestNext } from '../../components/RestTimer'
import { Stepper } from '../../components/Stepper'
import { TopBar } from '../../components/TopBar'
import { Button, Chip, ErrorState, Press, Spinner, T, tap } from '../../components/ui'
import { api, isCustom, newIdempotencyKey, openWorkoutOf, type Session, type SessionExercise } from '../../lib/api'
import { COMPOUND, increment, stalled, suggestNext, workingWeight, type Suggestion } from '../../lib/progression'
import { keys, useExerciseHistory, useMe, useSession, useToolContext } from '../../lib/queries'
import { displayName, supersetLabel, swapNote } from '../../lib/session-helpers'
import { color, radius, space } from '../../lib/theme'
import { plateMath } from '../../lib/plates'
import { fromKg, toKg } from '../../lib/units'
import { useWatchWorkout, type WatchWorkout } from '../../lib/watch'
import { endRest as endLockScreenRest, onRestPushToken, prepareRest, startRest as startLockScreenRest } from '../../modules/rest-activity'
import { LOCAL_PREFIX, useWorkout, type FinishRequest } from '../../lib/workout-store'
import { saveFinishedWorkout } from '../../lib/finish-workout'
import { warmupRamp, WARMUP_REST_SECONDS } from '../../lib/warmups'
import { nextRow, settled, track, type LogTarget } from '../../lib/log-guard'
import { tweakFor, useTodayTweak, withTweak } from '../../lib/week-read/tweak'

export default function Workout() {
  const { id: sessionId } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const live = useSession(sessionId)
  const { data: me } = useMe()
  const unitRef = useRef<'LBS' | 'KG'>('LBS')
  unitRef.current = me?.displayWeightUnit ?? 'LBS'
  const [workoutId, setWorkoutId] = useState<string | null>(null)
  const [startError, setStartError] = useState<string | null>(null)

  const [other, setOther] = useState<OtherWorkout | null>(null)
  const [attempt, setAttempt] = useState(0)
  const begin = useWorkout((s) => s.begin)
  const adopt = useWorkout((s) => s.adopt)
  const stored = useWorkout((s) => (s.sessionId === sessionId ? s.workoutId : null))

  const frozen = useWorkout((s) => (s.sessionId === sessionId ? s.session : null))
  const base = frozen ?? live.data ?? null
  const tweak = useTodayTweak((s) => s.tweak)
  const lighter = !!base && tweakFor(tweak, base.id)
  const shown = useMemo(() => (base && lighter ? withTweak(base) : base), [base, lighter])

  useEffect(() => {
    if (stored && !frozen && live.data) adopt(live.data)
  }, [stored, frozen, live.data, adopt])

  const startedHere = useRef(false)
  useEffect(() => {
    if (!sessionId) return
    const w = useWorkout.getState()
    if (stored) {
      const stale = !!w.startedAt && localDay(new Date(w.startedAt)) !== localDay(new Date()) && !hasLogged(w)
      if (!stale) {
        startedHere.current = true
        setWorkoutId(stored)
        return
      }
      w.discard()
    } else if (w.workoutId && w.sessionId !== sessionId) {
      // A different session is open on this phone. Nothing logged in it: let it go. Otherwise ask.
      if (!hasLogged(w)) w.discard()
      else {
        setOther({ sessionId: w.sessionId!, name: w.session?.name ?? 'Your other workout', sets: loggedCount(w), local: true, workoutId: w.workoutId })
        return
      }
    }
    if (startedHere.current || !base) return
    startedHere.current = true

    const key = `start-${sessionId}-${localDay(new Date())}`
    api
      .startWorkout(sessionId, key)
      .then(async (r) => {
        begin(r.workoutId, base, key)
        // The server may already hold sets for it (started on another phone, or before a
        // reinstall). Continue from those instead of logging over them.
        try {
          const detail = await api.workoutDetail(r.workoutId)
          useWorkout.getState().seed(detail, unitRef.current)
        } catch {
          if (r.resumed) {
            startedHere.current = false
            setStartError("Couldn't load the sets you already logged in this workout. Check your connection and try again.")
            return
          }
        }
        setWorkoutId(r.workoutId)
      })
      .catch((e: unknown) => {
        const open = openWorkoutOf(e)
        if (open) {
          startedHere.current = false
          setOther({ sessionId: open.sessionId, name: open.sessionName, sets: open.sets, local: false, workoutId: open.workoutId })
          return
        }

        if (((e as { status?: number }).status ?? -1) === 0) {
          const local = `${LOCAL_PREFIX}${key}`
          begin(local, base, key)
          setWorkoutId(local)
          return
        }
        setStartError((e as Error).message)
      })
  }, [sessionId, stored, begin, base, attempt])

  if (other) {
    return (
      <OtherWorkoutOpen
        other={other}
        onResume={() => router.replace(`/workout/${other.sessionId}`)}
        onDiscarded={() => {
          setOther(null)
          setAttempt((n) => n + 1)
        }}
      />
    )
  }
  if (!base && (live.isLoading || !live.error)) return <Spinner />
  if (!base || startError) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 60, paddingHorizontal: space.xl }}>
        <TopBar icon="close" />
        <View style={{ height: space.lg }} />
        <ErrorState
          message={startError ?? (live.error as Error)?.message ?? 'Session not found.'}
          onRetry={() => {
            setStartError(null)
            startedHere.current = false
            if (!base) void live.refetch()
            setAttempt((n) => n + 1)
          }}
        />
      </View>
    )
  }
  if (base.exercises.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 60, paddingHorizontal: space.xl }}>
        <TopBar icon="close" />
        <T v="title" style={{ marginTop: space.xl }}>Nothing to do here yet</T>
        <T v="body" style={{ color: color.muted, marginTop: space.sm }}>{base.name} has no exercises. Add some from the Plan tab, then start it.</T>
      </View>
    )
  }
  if (!workoutId) return <Spinner />
  const planChanged = !!frozen && !!live.data && sessionShape(frozen) !== sessionShape(live.data)
  return <GymMode session={shown!} planChanged={planChanged} lighter={lighter} />
}

interface OtherWorkout {
  sessionId: string
  name: string
  sets: number

  local: boolean
  workoutId: string
}

function sessionShape(s: Session) {
  return s.exercises.map((e) => [e.id, e.exerciseId, e.sets, e.repsMin, e.repsMax, e.warmupSets ?? 0].join(':')).join('|')
}

const hasLogged = (w: { sets: Record<string, unknown[]>; extras: Record<string, unknown[]> }) =>
  Object.values(w.sets).some((l) => l.length) || Object.values(w.extras).some((l) => l.length)
const loggedCount = (w: { sets: Record<string, unknown[]> }) => Object.values(w.sets).reduce((n, l) => n + l.length, 0)

function OtherWorkoutOpen({ other, onResume, onDiscarded }: { other: OtherWorkout; onResume: () => void; onDiscarded: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const discard = () => {
    Alert.alert(`Discard ${other.name}?`, `Its ${other.sets} logged set${other.sets === 1 ? '' : 's'} will be deleted. This can't be undone.`, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          setBusy(true)
          setError(null)
          try {
            if (other.local) useWorkout.getState().discard()
            else await api.discardWorkout(other.workoutId, newIdempotencyKey())
            tap('success')
            onDiscarded()
          } catch (e) {
            setError((e as Error).message)
          } finally {
            setBusy(false)
          }
        },
      },
    ])
  }
  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 60, paddingHorizontal: space.xl }}>
      <TopBar icon="close" />
      <T v="eyebrow" style={{ color: color.ember, marginTop: space.xl }}>In progress</T>
      <T v="title" style={{ marginTop: space.sm }}>{other.name} isn’t finished</T>
      <T v="body" style={{ color: color.muted, marginTop: space.sm }}>
        It has {other.sets} logged set{other.sets === 1 ? '' : 's'}{other.local ? '' : ' on your account'}. Finish it first, or discard it to start this one.
      </T>
      <Button label={`Resume ${other.name}`} style={{ marginTop: space.xl }} onPress={onResume} icon={<Icon name="play" size={16} tint="#140600" />} />
      <Button label="Discard it and start this one" kind="secondary" loading={busy} style={{ marginTop: space.md }} onPress={discard} />
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error}</T> : null}
    </View>
  )
}

function GymMode({ session, planChanged = false, lighter = false }: { session: Session; planChanged?: boolean; lighter?: boolean }) {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const qc = useQueryClient()
  const { data: me } = useMe()
  const unit = me?.displayWeightUnit ?? 'LBS'
  const kg = unit === 'KG'
  const rules = useToolContext().data?.activePlan?.progressionRules

  const { workoutId, sets, extras, cursor, setCursor, logSet, logExtra, undoLastSet, undoExtra, editSet, discard, restEndsAt, startRest, endRest, addRest, lastWeight, pending, flush, askEffort, setAskEffort } = useWorkout()
  const [editing, setEditing] = useState<{ slot: string; index: number } | null>(null)
  const [menu, setMenu] = useState(false)
  const [changeSeen, setChangeSeen] = useState(false)

  const [restHidden, setRestHidden] = useState(false)
  const newRest = useRef(false)
  const items = session.exercises
  const current = items[Math.min(cursor, items.length - 1)]
  const done = sets[current.id]?.length ?? 0
  const complete = done >= current.sets

  const [weight, setWeightRaw] = useState(0)
  // A loaded exercise you've never done has no weight yet. Show a blank to fill, never "bodyweight 0".
  const [weightEmpty, setWeightEmpty] = useState(false)
  const setWeight = (w: number) => {
    setWeightEmpty(false)
    setWeightRaw(w)
  }
  // The last working set logged, so rest can show it and offer a quick fix.
  const [lastLogged, setLastLogged] = useState<{ slot: string; index: number } | null>(null)
  const [reps, setReps] = useState(0)
  const [finishing, setFinishing] = useState(false)
  // Chose "Finish early": show the finish screen (how it felt, next time's weights, and any
  // trouble saving) instead of saving blind from the menu.
  const [endingEarly, setEndingEarly] = useState(false)
  const [finishError, setFinishError] = useState<{ message: string; request: FinishRequest | null } | null>(null)
  // Which kind of set the big button logs. Warm-ups and drop sets never count as working sets.
  const [mode, setMode] = useState<'working' | 'warmup' | 'drop'>('working')
  const [rir, setRir] = useState<number | undefined>()
  const lastRest = useRef(current.restSeconds)

  const [skipWarm, setSkipWarm] = useState<Record<string, true>>({})
  // The warm-up just logged, so rest can show it.
  const [lastWarm, setLastWarm] = useState<{ slot: string; label: string; value: string } | null>(null)

  const target = current.suggestedWeightKg != null ? fromKg(current.suggestedWeightKg, kg) : null
  useEffect(() => {
    const prev = sets[current.id]?.at(-1)
    const known = prev?.weight ?? target ?? lastWeight[current.exerciseId]
    setWeightRaw(known ?? 0)
    setWeightEmpty(known == null && isLoaded(current.exercise.equipment))
    setReps(prev?.reps ?? (current.amrap ? 10 : current.repsMax || current.repsMin || 10))
    setMode('working')
    setRir(undefined)
  }, [current.id]) // only when the exercise changes

  // Sets that arrive after the screen opened (picked up from the server on resume) carry
  // their weight forward, so set 3 starts where set 2 ended instead of asking for a weight.
  const loggedHere = sets[current.id]?.length ?? 0
  useEffect(() => {
    const prev = sets[current.id]?.at(-1)
    if (!weightEmpty || !prev || prev.status !== 'done') return
    setWeightRaw(prev.weight)
    setWeightEmpty(false)
    setReps(prev.reps)
  }, [loggedHere]) // only when the count of logged sets changes

  const step = stepFor(current)
  const warmLoggedOf = (item: SessionExercise) => (extras[item.id] ?? []).filter((x) => x.kind === 'warmup').length

  const warmIndexOf = (item: SessionExercise) => {
    const planned = item.warmupSets ?? 0
    const logged = warmLoggedOf(item)
    return planned > 0 && !(sets[item.id]?.length) && logged < planned && !skipWarm[item.id] ? logged : null
  }
  const plannedWarm = current.warmupSets ?? 0
  const warmIndex = warmIndexOf(current)
  const inWarmup = warmIndex !== null
  const workWeight = sets[current.id]?.at(-1)?.weight ?? target ?? lastWeight[current.exerciseId] ?? null
  const ramp = warmupRamp(plannedWarm, workWeight ?? 0, step)

  const wasWarm = useRef<{ id: string; on: boolean }>({ id: current.id, on: false })
  useEffect(() => {
    const prev = wasWarm.current
    wasWarm.current = { id: current.id, on: inWarmup }
    if (inWarmup) {
      const s = ramp[warmIndex!]
      setWeightRaw(s.weight)
      setWeightEmpty(workWeight == null && isLoaded(current.exercise.equipment))
      setReps(s.reps)
      setMode('warmup')
    } else if (prev.id === current.id && prev.on) {
      setWeightRaw(workWeight ?? 0)
      setWeightEmpty(workWeight == null && isLoaded(current.exercise.equipment))
      setReps(current.amrap ? 10 : current.repsMax || current.repsMin || 10)
      setMode('working')
    }
  }, [current.id, warmIndex])

  useEffect(() => {
    // Retry anything queued while offline.
    const id = setInterval(() => void flush(), 15_000)
    return () => clearInterval(id)
  }, [flush])

  const partner = useMemo(() => supersetPartner(session, current), [session, current])
  const totalSets = items.reduce((n, e) => n + e.sets, 0)
  const loggedSets = items.reduce((n, e) => n + Math.min(e.sets, sets[e.id]?.length ?? 0), 0)
  function stepFor(item: SessionExercise) {
    const compound = COMPOUND.has(item.exercise.movementPattern ?? '')
    return kg ? (compound ? 2.5 : 1) : compound ? 5 : 2.5
  }

  function onLog(w = weight, r = reps) {
    const partnerIdx = partner ? items.indexOf(partner) : -1
    const partnerDone = partner ? (sets[partner.id]?.length ?? 0) : 0
    const partnerOpen = !!partner && partnerDone < partner.sets

    const partnerBehind = partnerOpen && partnerDone <= done

    const partnerFirst = partnerOpen && !partnerBehind && partnerDone === done + 1 && partnerIdx < cursor

    const lastOfWorkout = done < current.sets && loggedSets + 1 >= totalSets
    // In a superset, rest only after both halves of the round.
    const rest = partnerBehind || lastOfWorkout ? 0 : current.restSeconds
    setLastLogged({ slot: current.id, index: done })
    setLastWarm(null)
    setRestHidden(false)
    newRest.current = true
    lastRest.current = rest
    // Where the workout goes next. With rest, it moves in the same update as the set, so the rest
    // screen never shows a finished exercise whose Log button does nothing. Without rest, the set
    // screen shows the last dot fill first, then slides on.
    const toPartner = (partnerBehind || partnerFirst) && partnerIdx >= 0
    const after = toPartner ? null : nextRow(items, cursor, { ...sets, [current.id]: [...(sets[current.id] ?? []), {}] })
    const moveNow = toPartner ? partnerIdx : after !== null && rest > 0 ? after : undefined
    logSet({ exerciseId: current.exerciseId, slot: current.id, weight: w, reps: r, unit, restSeconds: rest, rir: askEffort ? rir : undefined, cursor: moveNow })
    setRir(undefined)
    tap('medium')
    if (after !== null && moveNow === undefined) {
      const from = current.id
      // Only if the person is still on the exercise they just finished.
      setTimeout(() => {
        const st = useWorkout.getState()
        if (items[st.cursor]?.id === from) setCursor(after)
      }, 450)
    }
  }

  // The Log button is in the same place on the set screen and on rest. When what it logs changes
  // (a set was just logged, rest opened, the exercise moved on), a tap in the next moment was aimed
  // at the old button: ignore it rather than log a set that wasn't done.
  const logKey = `${current.id}:${done}:${warmLoggedOf(current)}:${showRestNow()}`
  const logTarget = useRef<LogTarget | null>(null)
  logTarget.current = track(logTarget.current, logKey, Date.now())
  const steady = () => settled(logTarget.current, Date.now())
  function showRestNow() {
    return !!restEndsAt && !restHidden
  }

  function pickMode(next: 'working' | 'warmup' | 'drop') {
    if (next === mode) return

    if (inWarmup && next === 'working') return skipWarmups()
    const working = sets[current.id]?.at(-1)?.weight ?? target ?? lastWeight[current.exerciseId] ?? weight

    if (next === 'warmup') setWeight(Math.max(0, Math.round((working * 0.5) / step) * step))
    else if (next === 'drop') setWeight(Math.max(0, Math.round((working * 0.8) / step) * step))
    else if (next === 'working') setWeight(working)
    setMode(next)
    tap('light')
  }

  function onLogWarmup(w = weight, r = reps) {
    if (warmIndex === null) return
    const n = warmIndex + 1
    logExtra({ exerciseId: current.exerciseId, slot: current.id, kind: 'warmup', weight: w, reps: r, unit })
    setLastWarm({ slot: current.id, label: `Warm-up ${n} of ${plannedWarm}`, value: fmtSet(w, r) ?? '' })
    setLastLogged(null)
    setRestHidden(false)
    newRest.current = true
    lastRest.current = WARMUP_REST_SECONDS
    startRest(WARMUP_REST_SECONDS)
    tap('medium')
  }

  function skipWarmups() {
    setSkipWarm((x) => ({ ...x, [current.id]: true }))
    tap('light')
  }

  function onLogExtra() {
    if (mode === 'working') return
    if (inWarmup && mode === 'warmup') return onLogWarmup()
    logExtra({ exerciseId: current.exerciseId, slot: current.id, kind: mode, weight, reps, unit })
    tap('medium')
    if (mode === 'drop') pickMode('working')
  }

  const extraList = extras[current.id] ?? []
  const warmups = extraList.filter((x) => x.kind === 'warmup').length
  const drops = extraList.length - warmups

  const history = useExerciseHistory(items.map((e) => e.exerciseId), loggedSets >= totalSets)
  const suggestions = useMemo(
    () =>
      items.flatMap((e): NextTime[] => {
        const done = (sets[e.id] ?? []).filter((x) => x.status === 'done')
        const s = suggestNext({ sets: e.sets, repsMin: e.repsMin, repsMax: e.repsMax, amrap: e.amrap, movementPattern: e.exercise.movementPattern }, done, unit, rules)
        if (!s) return []
        const step = increment(e.exercise.movementPattern, unit)
        const past = (history.data?.[e.exerciseId] ?? [])
          .filter((h) => h.workoutId !== workoutId)
          .map((h) => ({ date: h.date, weight: fromKg(workingWeight(h.sets.map((x) => ({ weight: x.weightKg, reps: x.reps }))), kg) }))
        const stall = s.kind === 'hold' ? stalled([...past, { date: new Date().toISOString(), weight: s.from }], rules?.stallWeeks ?? 3, new Date()) : null
        return [{ item: e, suggestion: s, step, stall: stall ? { ...stall, deload: Math.max(step, Math.floor((s.from * 0.9) / step) * step) } : null }]
      }),
    [items, sets, unit, rules, history.data, workoutId, kg],
  )

  async function onFinish(feeling?: 'EASY' | 'RIGHT' | 'HARD', targets: { sessionExerciseId: string; weight: number }[] = []) {
    setFinishing(true)
    setFinishError(null)
    const req: FinishRequest = {
      sessionId: session.id,
      planId: session.planId,
      feeling,
      targets: targets.map((t) => ({ sessionExerciseId: t.sessionExerciseId, weightKg: toKg(t.weight, kg) })),
      unit,
      endedAt: useWorkout.getState().finishLater?.endedAt ?? new Date().toISOString(),
    }
    const result = await saveFinishedWorkout(req)
    if (!result.ok) {
      setFinishError({ message: result.message, request: result.offline ? req : null })
      setFinishing(false)
      return
    }
    await qc.invalidateQueries({ queryKey: keys.context })
    void qc.invalidateQueries({ queryKey: ['progress'] })
    void qc.invalidateQueries({ queryKey: ['history'] })
    router.replace('/(tabs)')
  }

  /** No signal at the end: keep everything on the phone and save it as soon as the signal is back. */
  function onFinishLater(req: FinishRequest) {
    useWorkout.getState().setFinishLater(req)
    router.replace('/(tabs)')
  }

  const allDone = loggedSets >= totalSets

  const ordered = [...items.slice(cursor + 1), ...items.slice(0, cursor)]
  const nextItem = !complete ? current : ordered.find((e) => (sets[e.id]?.length ?? 0) < e.sets)

  const nextIsCurrent = nextItem === current
  const nextWeight = nextItem ? (nextIsCurrent ? (weightEmpty ? null : weight) : startingWeight(nextItem)) : null
  const nextReps = nextItem ? (nextIsCurrent ? reps : nextItem.amrap ? null : nextItem.repsMax || nextItem.repsMin || null) : null
  const unitLabel = kg ? 'kg' : 'lb'
  const fmtSet = (w: number | null, r: number | null) => (w == null ? null : `${w === 0 ? 'BW' : `${w} ${unitLabel}`}${r ? ` × ${r}` : ''}`)
  const nextSetNumber = nextItem ? (sets[nextItem.id]?.length ?? 0) + 1 : 0

  const nextWarmIndex = nextItem ? (nextIsCurrent ? warmIndex : warmIndexOf(nextItem)) : null
  const nextWarm = nextItem && nextWarmIndex !== null && !nextIsCurrent
    ? warmupRamp(nextItem.warmupSets ?? 0, startingWeight(nextItem) ?? 0, stepFor(nextItem))[nextWarmIndex]
    : null
  const nextShownWeight = nextWarm ? (startingWeight(nextItem!) == null ? null : nextWarm.weight) : nextWeight
  const nextShownReps = nextWarm ? nextWarm.reps : nextReps
  const nextLabel = nextItem
    ? nextWarmIndex !== null ? `Warm-up ${nextWarmIndex + 1} of ${nextItem.warmupSets}` : `Set ${nextSetNumber} of ${nextItem.sets}`
    : ''

  const upNext = nextItem
    ? [displayName(nextItem), nextLabel, fmtSet(nextShownWeight, nextShownReps)].filter(Boolean).join(' · ')
    : 'Last set done'

  function startingWeight(item: SessionExercise) {
    const t = item.suggestedWeightKg != null ? fromKg(item.suggestedWeightKg, kg) : null
    return sets[item.id]?.at(-1)?.weight ?? t ?? lastWeight[item.exerciseId] ?? (isLoaded(item.exercise.equipment) ? null : 0)
  }

  const justDoneSet = lastLogged ? sets[lastLogged.slot]?.[lastLogged.index] : undefined
  const justDoneItem = lastLogged ? items.find((e) => e.id === lastLogged.slot) : undefined
  const justDone: RestJustDone | null = lastWarm
    ? { label: `${nextItem && nextItem.id !== lastWarm.slot ? `${displayName(current)} · ` : ''}${lastWarm.label}`, value: lastWarm.value, editable: false }
    : lastLogged && justDoneSet && justDoneItem
      ? {
          label: `${nextItem && nextItem.id !== lastLogged.slot ? `${displayName(justDoneItem)} · ` : ''}Set ${lastLogged.index + 1} of ${justDoneItem.sets}`,
          value: fmtSet(justDoneSet.weight, justDoneSet.reps) ?? '',
        }
      : null
  const restNext: RestNext | null = nextItem
    ? {
        exercise: nextItem.exercise,
        name: displayName(nextItem),
        isNew: nextSetNumber === 1 && !warmLoggedOf(nextItem),
        setNumber: nextWarmIndex !== null ? nextWarmIndex + 1 : nextSetNumber,
        setCount: nextWarmIndex !== null ? nextItem.warmupSets ?? 0 : nextItem.sets,
        warmup: nextWarmIndex !== null,
        aim: nextWarmIndex !== null ? `Light, to get ready for ${nextItem.sets} × ${repRange(nextItem)}` : aimText(nextItem),
        aimShort: nextWarmIndex !== null ? 'Warm-up' : nextItem.amrap ? 'Max reps' : `Aim ${repRange(nextItem)}`,
        repsLabel: nextItem.perSide ? 'Reps per side' : 'Reps',
        cue: nextItem.exercise.focusCues.length ? nextItem.exercise.focusCues[(nextSetNumber - 1) % nextItem.exercise.focusCues.length] : null,
      }
    : null
  const showRest = !!restEndsAt && !!restNext && !restHidden

  const restStartedAt = useRef<number | null>(null)
  const restWasEnding = useRef<number | null>(null)

  const restPushed = useRef(false)

  const lockRest = useRef<{ startedAt: number; endsAt: number; next: string; token: string | null } | null>(null)
  // iOS pauses Steady while the phone is locked, so the server removes the countdown at 0:00.
  const sendRestEnd = useCallback((token: string) => {
    const rest = lockRest.current
    if (!rest || rest.token === token || useWorkout.getState().restEndsAt !== rest.endsAt || rest.endsAt <= Date.now()) return
    rest.token = token
    restPushed.current = true
    api
      .scheduleRestEnd({ token, endsInMs: Math.max(0, rest.endsAt - Date.now()), startedAt: rest.startedAt, endsAt: rest.endsAt, next: rest.next })
      .catch((e: unknown) => console.warn('Could not schedule the end of the lock-screen rest timer.', e))
  }, [])

  useEffect(() => onRestPushToken(sendRestEnd), [sendRestEnd])
  useEffect(() => {
    if (restEndsAt) {
      // A set logged during rest starts a fresh rest; +15s only moves the end.
      if (newRest.current || restStartedAt.current === null) restStartedAt.current = Date.now()
      newRest.current = false
      restWasEnding.current = restEndsAt
      const startedAt = restStartedAt.current
      lockRest.current = { startedAt, endsAt: restEndsAt, next: upNext, token: null }
      void startLockScreenRest(startedAt, restEndsAt, session.name, upNext).then(({ pushToken }) => {
        if (pushToken) sendRestEnd(pushToken)
      })
    } else if (restStartedAt.current !== null) {
      const skipped = (restWasEnding.current ?? 0) - Date.now() > 1500
      restStartedAt.current = null
      restWasEnding.current = null
      lockRest.current = null
      void endLockScreenRest(skipped)
      if (skipped && restPushed.current) void api.cancelRestEnd().catch(() => undefined)
      restPushed.current = false
    }
  }, [restEndsAt]) // only when rest starts, moves or ends
  // Rest now stays on screen past zero, so close the lock-screen timer when it runs out, as before.
  useEffect(() => {
    if (!restEndsAt) return
    const id = setTimeout(() => {
      if (restStartedAt.current === null) return
      restStartedAt.current = null
      restWasEnding.current = null
      void endLockScreenRest(false)
    }, Math.max(0, restEndsAt - Date.now()) + 500)
    return () => clearTimeout(id)
  }, [restEndsAt])

  const watchWorkout = useMemo<WatchWorkout>(
    () => ({
      sessionId: session.id,
      exercise: displayName(current),
      setNumber: Math.min(done + 1, current.sets),
      setCount: current.sets,
      weight,
      reps,
      unit: kg ? 'kg' : 'lb',
      step,
      restEndsAt: restEndsAt ?? null,
      restSeconds: restEndsAt ? lastRest.current || current.restSeconds || null : null,
      next: restEndsAt ? upNext : null,
      complete: allDone,
    }),
    [session.id, current, done, weight, reps, kg, step, restEndsAt, upNext, allDone],
  )
  useWatchWorkout(watchWorkout, {
    logSet: (w, r) => {
      if (allDone || complete) return
      setWeight(w)
      setReps(r)
      if (inWarmup) onLogWarmup(w, r)
      else onLog(w, r)
    },
    skipRest: endRest,
  })
  // Ask for the rest-done alert as the workout opens, so the prompt never lands mid-rest. Wait for
  // the exercise card to finish sliding in first: a system prompt over that animation can leave it
  // stuck half-faded.
  useEffect(() => {
    const ask = setTimeout(() => void prepareRest(), 900)
    return () => {
      clearTimeout(ask)
      void endLockScreenRest(true)
      if (restPushed.current) void api.cancelRestEnd().catch(() => undefined)
    }
  }, [])

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.lg }}>
      <View style={{ paddingHorizontal: space.xl }}>
        <TopBar
          icon="close"
          title={session.name}
          onBack={() => router.back()}
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              {restEndsAt && restHidden ? <RestPill endsAt={restEndsAt} onPress={() => setRestHidden(false)} /> : null}
              <Press onPress={() => setMenu(true)} accessibilityLabel="Workout options" style={styles.more}>
                <T v="bodyStrong" style={{ color: color.muted }}>⋯</T>
              </Press>
            </View>
          }
        />
        <ProgressBar items={items} sets={sets} cursor={cursor} onJump={setCursor} />
        {planChanged && !changeSeen ? (
          <Press onPress={() => setChangeSeen(true)} haptic={null} accessibilityRole="button" accessibilityLabel="Your plan changed during this workout. It applies next time. Tap to hide." style={{ marginTop: space.sm }}>
            <T v="small" style={{ color: color.amber }}>Your plan changed during this workout. It applies next time.</T>
          </Press>
        ) : null}
      </View>

      {(allDone || endingEarly) && !restEndsAt ? (
        <Finish onFinish={onFinish} onKeepGoing={!allDone && !finishing ? () => { setEndingEarly(false); setFinishError(null) } : undefined} busy={finishing} error={finishError?.message ?? null} onLater={finishError?.request ? () => onFinishLater(finishError.request!) : undefined} sets={loggedSets} pending={pending.length} suggestions={suggestions} unit={kg ? 'kg' : 'lb'} onUndo={lastLogged ? () => { undoLastSet(lastLogged.slot); setCursor(items.findIndex((e) => e.id === lastLogged.slot)); setLastLogged(null) } : undefined} />
      ) : (
        <Animated.View key={current.id} entering={showRest ? undefined : FadeInRight.springify().damping(20)} exiting={showRest ? undefined : FadeOutLeft.duration(150)} style={{ flex: 1, paddingHorizontal: space.xl }}>
          {/* What the set is about scrolls when space is tight; the controls below always stay in reach. */}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: space.md }} showsVerticalScrollIndicator={false}>
            <View style={styles.hero}>
              <View style={{ flex: 1, paddingRight: space.md }}>
                <T v="small" numberOfLines={1}>
                  Exercise {cursor + 1} of {items.length}
                  {current.section ? ` · ${current.section}` : ''}
                </T>
                <T v="title" style={{ marginTop: space.sm }} numberOfLines={2}>{displayName(current)}</T>
                <T v="body" style={{ color: color.muted, marginTop: 4 }}>
                  {plannedWarm ? `${plannedWarm} warm-up${plannedWarm === 1 ? '' : 's'}, then ` : ''}{current.sets} sets · {aimText(current)}
                </T>
                <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md, flexWrap: 'wrap' }}>
                  {lighter ? <Chip label="One set fewer today" tone="amber" /> : null}
                  {isCustom(current.exercise) ? <Chip label="Custom" /> : null}
                  {supersetLabel(session, current) ? <Chip label={`Superset with ${partner ? displayName(partner) : ''}`} tone="amber" /> : null}
                  {target != null ? <Chip label={`Target: ${target} ${kg ? 'kg' : 'lb'}`} tone="ember" /> : null}
                  {lastWeight[current.exerciseId] ? <Chip label={`Last: ${lastWeight[current.exerciseId]} ${kg ? 'kg' : 'lb'}`} /> : null}
                </View>
              </View>
              {hasVisual(current.exercise) ? <View style={styles.figure}><ExerciseVisual exercise={current.exercise} height={120} playing={!showRest} /></View> : null}
            </View>

            <SetDots
              warmTotal={skipWarm[current.id] && !warmups ? 0 : plannedWarm}
              warmDone={extraList.filter((x) => x.kind === 'warmup')}
              warmNext={warmIndex}
              total={current.sets}
              sets={sets[current.id] ?? []}
              nextIsWorking={!inWarmup}
              onPressSet={(i) => setEditing({ slot: current.id, index: i })} />
            {done > 0 ? (
              <Press onPress={() => undoLastSet(current.id)} accessibilityLabel="Undo last set" style={styles.undo}>
                <Icon name="undo" size={14} tint={color.muted} />
                <T v="small">Undo set {done}</T>
                <T v="small" style={{ color: color.faint }}>· tap a set to change it</T>
              </Press>
            ) : null}

            {extraList.length ? (
              <Press onPress={() => undoExtra(current.id)} accessibilityLabel={`Undo last ${extraList.at(-1)!.kind === 'warmup' ? 'warm-up' : 'drop set'}`} style={styles.undo}>
                <T v="small" style={{ color: color.chalk }}>
                  {[warmups ? `${warmups} warm-up${warmups === 1 ? '' : 's'}` : '', drops ? `${drops} drop set${drops === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}
                </T>
                <Icon name="undo" size={14} tint={color.muted} />
                <T v="small">Undo last</T>
              </Press>
            ) : null}

            {current.exercise.focusCues[0] ? (
              <T v="small" style={{ marginTop: space.md }}>
                <T v="small" style={{ color: color.chalk }}>Cue · </T>
                {current.exercise.focusCues[done % current.exercise.focusCues.length]}
              </T>
            ) : null}
            {swapNote(session, current) ? <T v="small" style={{ marginTop: 4 }}>{swapNote(session, current)}</T> : null}
          </ScrollView>

          <View style={{ gap: space.md }}>
            <View style={styles.modes} accessibilityRole="tablist">
              {(['warmup', 'working', 'drop'] as const).map((m) => {
                const off = m === 'drop' && done === 0
                return (
                  <Press key={m} onPress={() => pickMode(m)} disabled={off} accessibilityRole="tab" accessibilityState={{ selected: mode === m, disabled: off }} style={[styles.mode, mode === m && styles.modeOn, off && { opacity: 0.35 }]}>
                    <T v="small" style={{ color: mode === m ? color.bg : color.chalk }}>{m === 'warmup' ? 'Warm-up' : m === 'working' ? 'Working' : 'Drop set'}</T>
                  </Press>
                )
              })}
            </View>
            <Stepper label="Weight" value={weight} unit={weightEmpty ? 'pick a starting weight' : weight === 0 ? 'bodyweight' : kg ? 'kg' : 'lb'} step={step} onChange={setWeight} empty={weightEmpty} emptyStart={step * 10} />
            {weight > 0 && current.exercise.equipment.includes('barbell') ? <Plates total={weight} unit={kg ? 'kg' : 'lb'} /> : null}
            <Stepper label={current.perSide ? 'Reps per side' : 'Reps'} value={reps} step={1} min={1} onChange={setReps} />
            {askEffort && mode === 'working' && !complete ? (
              <View style={styles.effort}>
                <T v="small" style={{ flex: 1 }}>Reps left in the tank</T>
                {[0, 1, 2, 3].map((n) => (
                  <Press key={n} onPress={() => setRir(rir === n ? undefined : n)} accessibilityRole="radio" accessibilityState={{ selected: rir === n }} accessibilityLabel={`${n === 3 ? '3 or more' : n} reps left`} style={[styles.rir, rir === n && styles.modeOn]}>
                    <T v="numberSmall" style={{ color: rir === n ? color.bg : color.chalk }}>{n === 3 ? '3+' : n}</T>
                  </Press>
                ))}
              </View>
            ) : null}
            {inWarmup && mode === 'warmup' ? (
              <>
                <Button label={weightEmpty ? 'Pick a weight first' : `Log warm-up ${warmIndex! + 1} of ${plannedWarm}`} disabled={weightEmpty} onPress={() => steady() && onLogWarmup()} icon={<Icon name="check" size={18} tint="#140600" strokeWidth={2.4} />} />
                <Press onPress={skipWarmups} accessibilityLabel="Skip warm-ups and go to working sets" style={styles.skip}>
                  <T v="small" style={{ color: color.muted }}>Skip warm-ups</T>
                </Press>
              </>
            ) : mode !== 'working' ? (
              <Button label={mode === 'warmup' ? 'Log warm-up' : 'Log drop set'} kind="secondary" onPress={onLogExtra} icon={<Icon name="check" size={18} strokeWidth={2.4} />} />
            ) : complete ? (
              <Button label={nextItem && nextItem !== current ? `Next: ${displayName(nextItem)}` : 'Finish'} kind="secondary" onPress={() => nextItem && setCursor(items.indexOf(nextItem))} />
            ) : (
              <Button label={weightEmpty ? 'Pick a weight first' : `Log set ${done + 1} of ${current.sets}`} disabled={weightEmpty} onPress={() => steady() && onLog()} icon={<Icon name="check" size={18} tint="#140600" strokeWidth={2.4} />} />
            )}
          </View>
        </Animated.View>
      )}

      <SetEditSheet
        open={editing !== null}
        set={editing !== null ? sets[editing.slot]?.[editing.index] ?? null : null}
        index={editing?.index ?? 0}
        unitLabel={kg ? 'kg' : 'lb'}
        step={step}
        onClose={() => setEditing(null)}
        onSave={(w, r) => {
          if (editing !== null) editSet(editing.slot, editing.index + 1, w, r, unit)
          setEditing(null)
        }}
      />
      <Sheet open={menu} onClose={() => setMenu(false)} title="Workout">
        <View style={{ gap: space.sm }}>
          <Button label="Keep going" kind="secondary" onPress={() => setMenu(false)} />
          <Press onPress={() => setAskEffort(!askEffort)} accessibilityRole="switch" accessibilityState={{ checked: askEffort }} style={styles.toggleRow}>
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">Rate each set's effort</T>
              <T v="small">Asks how many more reps you had left.</T>
            </View>
            <View style={[styles.switch, askEffort && { backgroundColor: color.ember }]}>
              <View style={[styles.knob, askEffort && { alignSelf: 'flex-end' }]} />
            </View>
          </Press>
          {loggedSets > 0 ? <Button label="Finish early and save" kind="secondary" onPress={() => { setMenu(false); if (restEndsAt) endRest(); setEndingEarly(true) }} /> : null}
          <Press
            onPress={() => {
              const drop = () => {
                setMenu(false)
                discard()
                // Today asks the server again once the discard has reached it, so the card goes.
                void qc.invalidateQueries({ queryKey: keys.context })
                void flush().finally(() => void qc.invalidateQueries({ queryKey: keys.context }))
                router.replace('/(tabs)')
              }
              // Discarding deletes every logged set, so ask first when there is anything to lose.
              if (!loggedSets) return drop()
              Alert.alert('Discard this workout?', `Your ${loggedSets} logged set${loggedSets === 1 ? '' : 's'} will be deleted. This can't be undone.`, [
                { text: 'Keep it', style: 'cancel' },
                { text: 'Discard', style: 'destructive', onPress: drop },
              ])
            }}
            accessibilityLabel="Discard this workout"
            style={styles.discard}
          >
            <Icon name="trash" size={18} tint={color.danger} />
            <T v="bodyStrong" style={{ color: color.danger }}>Discard workout{loggedSets ? ` (${loggedSets} set${loggedSets === 1 ? '' : 's'})` : ''}</T>
          </Press>
          <T v="small" style={{ textAlign: 'center' }}>Discarding deletes this workout. Your plan is not changed.</T>
        </View>
      </Sheet>

      {/* Mounted for the whole workout so the 3D demo is already drawn when rest starts; it fades in and out. */}
      {restNext && !allDone ? (
        <RestTimer
          visible={showRest}
          endsAt={restEndsAt}
          total={lastRest.current || current.restSeconds || 60}
          progressLabel={`Exercise ${items.indexOf(nextItem!) + 1} of ${items.length}`}
          next={restNext}
          justDone={justDone}
          weight={nextIsCurrent ? weight : nextShownWeight ?? 0}
          weightEmpty={nextIsCurrent ? weightEmpty : nextShownWeight == null}
          reps={nextIsCurrent ? reps : nextShownReps ?? reps}
          unitLabel={unitLabel}
          step={step}
          emptyStart={step * 10}
          onWeight={setWeight}
          onReps={setReps}
          onEditJustDone={() => lastLogged && setEditing(lastLogged)}
          onUndoJustDone={lastLogged && (sets[lastLogged.slot]?.length ?? 0) === lastLogged.index + 1 ? () => {
            undoLastSet(lastLogged.slot)
            setCursor(items.findIndex((e) => e.id === lastLogged.slot))
            setLastLogged(null)
          } : undefined}
          onAdd={() => addRest(15)}
          onBack={() => setRestHidden(true)}
          onLog={() => {
            if (!nextIsCurrent || weightEmpty || complete || !steady()) return
            if (inWarmup) return onLogWarmup()
            onLog()
          }}
        />
      ) : null}
    </View>
  )
}

function repRange(e: SessionExercise) {
  const min = e.repsMin || e.repsMax
  const max = e.repsMax || min
  return `${min === max ? min : `${min}–${max}`}${e.perSide ? ' per side' : ''}`
}

function aimText(e: SessionExercise) {
  if (e.amrap) return 'Max reps'
  const range = repRange(e)
  return e.perSide ? `Aim ${range.replace(' per side', '')} reps per side` : `Aim ${range} reps`
}

/** Equipment that takes a load you choose. Without any, a blank weight means bodyweight. */
const LOADED = ['barbell', 'dumbbell', 'cable', 'machine', 'kettlebell', 'leg-press', 'smith', 'ez', 'trap bar', 'plate', 'sled']
function isLoaded(equipment: string[]) {
  return equipment.some((e) => LOADED.some((l) => e.toLowerCase().includes(l)))
}

function supersetPartner(session: Session, item: SessionExercise): SessionExercise | null {
  const label = supersetLabel(session, item)
  if (!label) return null
  return session.exercises.find((e) => e.id !== item.id && supersetLabel(session, e) === label) ?? null
}

function ProgressBar({ items, sets, cursor, onJump }: { items: SessionExercise[]; sets: Record<string, unknown[]>; cursor: number; onJump: (i: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginTop: space.lg, marginBottom: space.xl }}>
      {items.map((e, i) => {
        const n = Math.min(e.sets, sets[e.id]?.length ?? 0)
        const pct = n / e.sets
        return (
          <Press key={e.id} haptic="light" onPress={() => onJump(i)} accessibilityLabel={`Go to ${displayName(e)}`} style={{ flex: 1, height: 18, justifyContent: 'center' }}>
            <View style={[styles.seg, i === cursor && { backgroundColor: color.lineStrong }]}>
              <View style={[styles.segFill, { width: `${pct * 100}%`, backgroundColor: pct >= 1 ? color.sage : color.ember }]} />
            </View>
          </Press>
        )
      })}
    </View>
  )
}

function SetEditSheet({ open, set, index, unitLabel, step, onClose, onSave }: { open: boolean; set: { weight: number; reps: number } | null; index: number; unitLabel: string; step: number; onClose: () => void; onSave: (weight: number, reps: number) => void }) {
  const [w, setW] = useState(0)
  const [r, setR] = useState(0)
  const [forKey, setForKey] = useState<string | null>(null)
  const key = open && set ? `${index}:${set.weight}:${set.reps}` : null
  if (key !== forKey) {
    setForKey(key)
    if (set) {
      setW(set.weight)
      setR(set.reps)
    }
  }
  if (!open || !set) return null
  return (
    <Sheet open onClose={onClose} title={`Set ${index + 1}`} footer={<View style={{ paddingTop: space.md }}><Button label="Save" onPress={() => onSave(w, r)} /></View>}>
      <NumberRow label={`Weight (${unitLabel})`} value={w} step={step} min={0} max={2000} onChange={setW} />
      <NumberRow label="Reps" value={r} min={1} max={200} onChange={setR} />
    </Sheet>
  )
}

function SetDots({ warmTotal, warmDone, warmNext, total, sets, nextIsWorking, onPressSet }: { warmTotal: number; warmDone: { weight: number; reps: number }[]; warmNext: number | null; total: number; sets: { weight: number; reps: number }[]; nextIsWorking: boolean; onPressSet: (i: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xl, flexWrap: 'wrap' }}>
      {/* Planned warm-ups first: amber, dashed until logged, never counted as working sets. */}
      {Array.from({ length: Math.max(warmTotal, warmDone.length) }, (_, i) => {
        const s = warmDone[i]
        return (
          <View key={`w${i}`} accessibilityLabel={s ? `Warm-up ${i + 1}: ${s.weight || 'bodyweight'} for ${s.reps}` : `Warm-up ${i + 1}`} style={[styles.dot, styles.warmDot, s ? styles.warmDone : warmNext === i && styles.warmNext]}>
            {s ? (
              <Animated.View entering={ZoomIn.springify().damping(14)} style={{ alignItems: 'center' }}>
                <T v="numberSmall" style={{ color: color.amber, fontSize: 13 }}>{s.weight || 'BW'}</T>
                <T v="small" style={{ color: color.amber, fontSize: 10, marginTop: -2, opacity: 0.75 }}>× {s.reps}</T>
              </Animated.View>
            ) : (
              <T v="numberSmall" style={{ color: warmNext === i ? color.amber : color.faint }}>W</T>
            )}
          </View>
        )
      })}
      {Array.from({ length: total }, (_, i) => {
        const s = sets[i]
        return (
          <Press key={i} haptic="light" disabled={!s} onPress={() => onPressSet(i)} accessibilityLabel={s ? `Set ${i + 1}: ${s.weight || 'bodyweight'} for ${s.reps}. Tap to change.` : `Set ${i + 1}`} style={[styles.dot, s ? styles.dotDone : nextIsWorking && i === sets.length && styles.dotNext]}>
            {s ? (
              <Animated.View entering={ZoomIn.springify().damping(14)} style={{ alignItems: 'center' }}>
                <T v="numberSmall" style={{ color: color.bg, fontSize: 13 }}>{s.weight || 'BW'}</T>
                <T v="small" style={{ color: '#0A0A0BAA', fontSize: 10, marginTop: -2 }}>× {s.reps}</T>
              </Animated.View>
            ) : (
              <T v="numberSmall" style={{ color: nextIsWorking && i === sets.length ? color.ember : color.faint }}>{i + 1}</T>
            )}
          </Press>
        )
      })}
    </View>
  )
}

function Plates({ total, unit }: { total: number; unit: 'lb' | 'kg' }) {
  const m = plateMath(total, unit)
  const text =
    'underBar' in m
      ? `Lighter than the ${m.bar} ${unit} bar`
      : m.perSide.length === 0
        ? `Empty ${m.bar} ${unit} bar`
        : `Each side: ${m.perSide.join(' + ')}${'remainder' in m ? `, plus ${m.remainder} ${unit} the plates can't make` : ''}`
  return (
    <T v="small" style={{ marginTop: -space.sm, textAlign: 'center' }} accessibilityLabel={`Plates. ${text}`}>
      {text}
    </T>
  )
}

interface NextTime {
  item: SessionExercise
  suggestion: Suggestion
  step: number

  stall: { weeks: number; weight: number; deload: number } | null
}

function Finish({ onFinish, onKeepGoing, busy, error, onLater, sets, pending, suggestions, unit, onUndo }: {
  onFinish: (f?: 'EASY' | 'RIGHT' | 'HARD', targets?: { sessionExerciseId: string; weight: number }[]) => void
  busy: boolean
  error: string | null

  onLater?: () => void

  onKeepGoing?: () => void
  sets: number
  pending: number
  suggestions: NextTime[]
  unit: 'kg' | 'lb'

  onUndo?: () => void
}) {
  const [feeling, setFeeling] = useState<'EASY' | 'RIGHT' | 'HARD' | undefined>()

  const [weights, setWeights] = useState<Record<string, number>>(() => Object.fromEntries(suggestions.map((n) => [n.item.id, n.suggestion.weight])))
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) => setSkipped((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const targets = suggestions.filter((n) => !skipped.has(n.item.id)).map((n) => ({ sessionExerciseId: n.item.id, weight: weights[n.item.id] ?? n.suggestion.weight }))
  const ups = suggestions.filter((n) => n.suggestion.kind === 'increase').length

  return (
    <Animated.View entering={FadeIn.duration(300)} style={{ flex: 1, paddingHorizontal: space.xl, gap: space.lg }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', gap: space.lg, paddingTop: space.xl }} showsVerticalScrollIndicator={false}>
        <Seal />
        <T v="display">{onKeepGoing ? 'Ending here.' : 'Session done.'}</T>
        <T v="body" style={{ color: color.muted }}>
          {sets} {sets === 1 ? 'set' : 'sets'} logged.{pending ? ` ${pending} not synced yet, but safe on this phone.` : ''}
        </T>

        {suggestions.length ? (
          <View style={styles.next}>
            <T v="heading">Next time</T>
            <T v="small" style={{ marginTop: 2 }}>
              {ups ? `${ups} ${ups === 1 ? 'lift moves' : 'lifts move'} up.` : 'Same weights, chase the top of the range.'} Tap one to leave it as is.
            </T>
            {suggestions.map((n) => {
              const off = skipped.has(n.item.id)
              const w = weights[n.item.id] ?? n.suggestion.weight
              const up = w > n.suggestion.from
              return (
                <View key={n.item.id} style={[styles.nextRow, off && { opacity: 0.4 }]}>
                  <Press onPress={() => toggle(n.item.id)} accessibilityRole="checkbox" accessibilityState={{ checked: !off }} accessibilityLabel={`${displayName(n.item)}: next time ${w} ${unit}. ${n.suggestion.reason}`} style={{ flex: 1, gap: 2 }}>
                    <T v="bodyStrong" numberOfLines={1}>{displayName(n.item)}</T>
                    <T v="small" numberOfLines={2}>{n.suggestion.reason}</T>
                    {n.stall && !off ? (
                      <View style={{ gap: 6, marginTop: 4 }}>
                        <T v="small" style={{ color: color.amber }}>
                          Stuck at {n.stall.weight} {unit} for {n.stall.weeks} weeks. Drop to {n.stall.deload} {unit} and build back up, or swap the exercise in your plan.
                        </T>
                        {w !== n.stall.deload ? (
                          <Press onPress={() => setWeights((x) => ({ ...x, [n.item.id]: n.stall!.deload }))} accessibilityLabel={`Deload ${displayName(n.item)} to ${n.stall.deload} ${unit}`} style={styles.deload}>
                            <T v="small" style={{ color: color.chalk }}>Deload to {n.stall.deload} {unit}</T>
                          </Press>
                        ) : null}
                      </View>
                    ) : null}
                  </Press>
                  <View style={styles.nudge}>
                    <Press onPress={() => setWeights((x) => ({ ...x, [n.item.id]: Math.max(0, Math.round((w - n.step) * 100) / 100) }))} disabled={off} accessibilityLabel={`Lower ${displayName(n.item)} by ${n.step} ${unit}`} style={styles.nudgeBtn}>
                      <Icon name="minus" size={16} />
                    </Press>
                    <T v="numberSmall" style={{ color: up ? color.ember : color.chalk, minWidth: 56, textAlign: 'center' }}>{w} {unit}</T>
                    <Press onPress={() => setWeights((x) => ({ ...x, [n.item.id]: Math.round((w + n.step) * 100) / 100 }))} disabled={off} accessibilityLabel={`Raise ${displayName(n.item)} by ${n.step} ${unit}`} style={styles.nudgeBtn}>
                      <Icon name="plus" size={16} />
                    </Press>
                  </View>
                </View>
              )
            })}
          </View>
        ) : null}

        <T v="body" style={{ color: color.muted }}>How did it feel?</T>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {(['EASY', 'RIGHT', 'HARD'] as const).map((f) => (
            <Press key={f} onPress={() => setFeeling(f)} style={[styles.feel, feeling === f && { backgroundColor: color.chalk }]}>
              <T v="bodyStrong" style={{ color: feeling === f ? color.bg : color.chalk }}>{f === 'EASY' ? 'Easy' : f === 'RIGHT' ? 'Just right' : 'Hard'}</T>
            </Press>
          ))}
        </View>
        {error ? <T v="small" style={{ color: color.danger }}>{error}</T> : null}
      </ScrollView>
      {onLater && !busy ? (
        <Button label="Save when I'm back online" onPress={onLater} />
      ) : null}
      <Button label={error ? 'Try again' : 'Save workout'} kind={onLater && !busy ? 'secondary' : 'primary'} onPress={() => onFinish(feeling, targets)} loading={busy} />
      {onKeepGoing ? (
        <Press onPress={onKeepGoing} accessibilityRole="button" style={{ alignSelf: 'center', paddingVertical: 4 }}>
          <T v="small">Keep going</T>
        </Press>
      ) : onUndo && !busy ? (
        <Press onPress={onUndo} accessibilityLabel="Undo the last set" style={{ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 }}>
          <Icon name="undo" size={14} tint={color.muted} />
          <T v="small">Undo last set</T>
        </Press>
      ) : null}
    </Animated.View>
  )
}

const SEAL = 104
const SEAL_R = 49
const SEAL_C = 2 * Math.PI * SEAL_R
const ASealCircle = Animated.createAnimatedComponent(Circle)

function Seal() {
  const p = useSharedValue(0.88)
  useEffect(() => {
    p.value = withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) })
  }, [p])
  const ring = useAnimatedProps(() => ({ strokeDashoffset: SEAL_C * (1 - p.value) }))
  return (
    <View style={{ width: SEAL, height: SEAL, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={SEAL} height={SEAL} style={StyleSheet.absoluteFill}>
        <Circle cx={SEAL / 2} cy={SEAL / 2} r={SEAL_R} stroke={color.line} strokeWidth={5} fill="none" />
        <ASealCircle cx={SEAL / 2} cy={SEAL / 2} r={SEAL_R} stroke={color.ember} strokeWidth={5} fill="none" strokeLinecap="round" strokeDasharray={`${SEAL_C} ${SEAL_C}`} animatedProps={ring} transform={`rotate(-90 ${SEAL / 2} ${SEAL / 2})`} />
      </Svg>
      <Animated.View entering={ZoomIn.delay(500).springify().damping(12)} style={styles.badge}>
        <Icon name="check" size={40} tint="#0A0A0B" strokeWidth={3} />
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  more: { flexDirection: 'row', alignItems: 'center', height: 44, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  undo: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.md, alignSelf: 'flex-start', paddingVertical: 4 },
  discard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 52, borderRadius: radius.md, backgroundColor: '#FF6B6B1A' },
  hero: { flexDirection: 'row', alignItems: 'flex-start' },
  figure: { width: 120, height: 120, borderRadius: radius.md, backgroundColor: color.surface, overflow: 'hidden' },
  seg: { height: 4, borderRadius: 2, backgroundColor: color.line, overflow: 'hidden' },
  segFill: { height: 4, borderRadius: 2 },
  dot: { width: 54, height: 54, borderRadius: radius.pill, borderWidth: 1.5, borderColor: color.line, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: color.sage, borderColor: color.sage },
  dotNext: { borderColor: color.ember },
  warmDot: { borderStyle: 'dashed', borderColor: '#F4C15D66' },
  warmDone: { borderStyle: 'solid', borderColor: color.amber, backgroundColor: color.amberSoft },
  warmNext: { borderColor: color.amber },
  skip: { alignSelf: 'center', paddingVertical: 6, paddingHorizontal: space.md, marginTop: -space.sm },
  feel: { flex: 1, height: 52, borderRadius: radius.md, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  next: { backgroundColor: color.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  nudge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  modes: { flexDirection: 'row', gap: 6, alignSelf: 'center', padding: 4, borderRadius: radius.pill, backgroundColor: color.surface },
  mode: { paddingHorizontal: space.md, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  modeOn: { backgroundColor: color.chalk },
  effort: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rir: { width: 44, height: 36, borderRadius: radius.pill, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: color.raised },
  switch: { width: 46, height: 28, borderRadius: 14, padding: 3, backgroundColor: color.line },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: color.chalk },
  deload: { alignSelf: 'flex-start', paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: color.amberSoft },
  nudgeBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  badge: { width: 80, height: 80, borderRadius: 40, backgroundColor: color.sage, alignItems: 'center', justifyContent: 'center' },
})

/** The phone's calendar day, so a late-evening start doesn't count as tomorrow. */
function localDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
