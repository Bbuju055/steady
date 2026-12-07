import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Modal, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Animated, { FadeIn, SlideInDown, ZoomIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Sheet } from '../../components/edit'
import { Icon } from '../../components/Icon'
import { TopBar } from '../../components/TopBar'
import { WeekSetup, type WeekChoice } from '../../components/WeekSetup'
import { Button, Card, Chip, ErrorState, formatReps, formatRest, Press, Rise, Screen, Spinner, T } from '../../components/ui'
import { api, type ImportView, type ParsedExercise, type ParsedProgram, type RowMatch, type Weekday } from '../../lib/api'
import { keys } from '../../lib/queries'
import { color, font, radius, space, WEEKDAY_SHORT } from '../../lib/theme'

export default function ReviewImport() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const qc = useQueryClient()
  const insets = useSafeAreaInsets()
  const { data: view, isLoading, error, refetch } = useQuery({
    queryKey: keys.import(id),
    queryFn: () => api.getImport(id),
    enabled: !!id,

    refetchInterval: (q) => (q.state.data?.status === 'PARSING' ? 2000 : false),
  })
  const [picking, setPicking] = useState<RowMatch | null>(null)
  const [done, setDone] = useState<null | 'started' | 'saved' | 'dismissed'>(null)
  const [settingWeek, setSettingWeek] = useState(false)
  const [week, setWeek] = useState<WeekChoice | null>(null)
  // Rows the person chose to keep as written. Custom exercises are created when the plan is built,
  // so this is only shown here; nothing needs to be saved.
  const [keptRows, setKeptRows] = useState<Set<string>>(new Set())

  const fix = useMutation({
    mutationFn: (input: { rowId: string; exerciseId: string | null }) => api.updateImport(id, { matches: { [input.rowId]: { exerciseId: input.exerciseId } } }),
    onSuccess: (next) => qc.setQueryData(keys.import(id), next),
  })
  const approve = useMutation({
    mutationFn: async (choice: WeekChoice) => {
      const { planId } = await api.approveImport(id)
      // The importer places sessions on the plan's own weekdays. Only save a schedule if the person changed it.
      if (!sameAsImported(choice, view?.draft?.program)) {
        const ctx = await api.context()
        const plan = ctx.activePlan
        if (!plan || plan.id !== planId) throw new Error('Your plan was built, but the week setup could not be saved. Set it from the Plan tab.')
        await api.editPlan(planId, plan.currentVersion, [{ type: 'schedule.set', ...choice }])
      }
    },
    onSuccess: async () => {
      setSettingWeek(false)
      setDone('started')
      await qc.invalidateQueries({ queryKey: keys.context })
      await qc.invalidateQueries({ queryKey: keys.me })
      void qc.invalidateQueries({ queryKey: ['connector'] })
      setTimeout(() => router.replace('/(tabs)'), 1600)
    },
  })

  // Keep it in the person's plans without touching the current one. The week is set when they start it.
  const saveForLater = useMutation({
    mutationFn: () => api.approveImport(id, { activate: false }),
    onSuccess: () => {
      setDone('saved')
      void qc.invalidateQueries({ queryKey: ['plans'] })
      void qc.invalidateQueries({ queryKey: ['connector'] })
      setTimeout(() => router.replace('/(tabs)'), 1800)
    },
  })
  const dismiss = useMutation({
    mutationFn: () => api.dismissImport(id),
    onSuccess: () => {
      setDone('dismissed')
      void qc.invalidateQueries({ queryKey: ['connector'] })
    },
  })
  const restore = useMutation({
    mutationFn: () => api.restoreImport(id),
    onSuccess: () => {
      setDone(null)
      void qc.invalidateQueries({ queryKey: ['connector'] })
    },
  })

  if (isLoading) return <Spinner />
  if (view?.status === 'PARSING') return <StillReading name={view.fileName} onLeave={() => router.replace('/(tabs)')} />
  if (error || !view?.draft) return <Screen bar={<TopBar />}><ErrorState message={(error as Error)?.message ?? view?.error ?? 'Import not found.'} onRetry={refetch} /></Screen>
  if (done === 'started') return <Built name={view.draft.program.name} />
  if (done === 'saved') return <Built name={view.draft.program.name} saved />
  if (done === 'dismissed') return <Dismissed onUndo={() => restore.mutate()} undoing={restore.isPending} error={restore.error as Error | null} onDone={() => router.replace('/(tabs)')} />

  const { program, matches } = view.draft
  const s = view.summary
  const needsYou = matches.filter((m) => m.status === 'suggested').length
  const newOnes = matches.filter((m) => m.status === 'unmatched')
  const blocking = view.blockingIssues

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <Screen bottomInset={210} bar={<TopBar icon="close" onBack={() => router.replace('/(tabs)')} right={view.status === 'NEEDS_REVIEW' ? <Press onPress={() => dismiss.mutate()} disabled={dismiss.isPending} accessibilityLabel="Dismiss this plan" style={styles.dismiss}><T v="bodyStrong" style={{ color: color.muted, fontSize: 15 }}>{dismiss.isPending ? 'Dismissing…' : 'Dismiss'}</T></Press> : null} />}>
        <Rise i={0}>
          <T v="eyebrow" style={{ color: color.ember }}>Review · {view.fileName ?? 'your plan'}</T>
          <T v="title" style={{ marginTop: space.sm }}>{program.name}</T>
          {program.goal ? <T v="body" style={{ color: color.muted, marginTop: 4 }}>{program.goal}</T> : null}
        </Rise>

        {s ? (
          <Rise i={1} style={styles.stats}>
            <Stat value={s.sessions} label="training days" />
            <Stat value={s.exercises} label="exercises" />
            <Stat value={s.matched} label="with demos" tone="sage" />
            {s.suggested ? <Stat value={s.suggested} label="to confirm" tone="amber" /> : null}
          </Rise>
        ) : null}

        <Rise i={2} style={styles.week}>
          {WEEKDAY_SHORT.map((d, i) => {
            const sess = program.sessions.find((x) => x.weekday === i)
            const rest = program.restWeekdays.includes(i as never)
            return (
              <View key={d} style={{ alignItems: 'center', gap: 6, flex: 1 }}>
                <T v="small" style={{ fontSize: 11 }}>{d}</T>
                <View style={[styles.weekDot, sess && styles.weekDotOn]}>
                  <T v="small" style={{ fontSize: 11, color: sess ? color.chalk : color.faint }}>{sess ? `D${sess.dayNumber ?? ''}` : rest ? 'Rest' : '–'}</T>
                </View>
              </View>
            )
          })}
        </Rise>

        {needsYou ? (
          <Rise i={3} style={[styles.banner, { backgroundColor: color.amberSoft }]}>
            <Icon name="info" size={18} tint={color.amber} />
            <T v="small" style={{ color: color.chalk, flex: 1 }}>{needsYou} exercise{needsYou > 1 ? 's' : ''} need a quick look. Tap a highlighted row to confirm the match.</T>
          </Rise>
        ) : (
          <Rise i={3} style={[styles.banner, { backgroundColor: color.sageSoft }]}>
            <Icon name="check" size={18} tint={color.sage} />
            <T v="small" style={{ color: color.chalk, flex: 1 }}>Every exercise is matched to a demo. Have a look, then build the plan.</T>
          </Rise>
        )}

        {newOnes.length ? (
          <Rise i={3} style={{ marginTop: space.md }}>
            <Card>
              <T v="heading">New to your library</T>
              <T v="small" style={{ marginTop: 4 }}>Steady has no demo for {newOnes.length > 1 ? 'these yet. They are' : 'this one yet. It is'} added as your own exercise when you build the plan. Tap to match it to a library exercise instead.</T>
              <View style={{ marginTop: space.md, gap: 6 }}>
                {newOnes.map((m) => (
                  <Press key={m.rowId} onPress={() => setPicking(m)} style={styles.row}>
                    <T v="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>{m.writtenName}</T>
                    {keptRows.has(m.rowId) ? <Chip label="Kept" tone="sage" /> : <Chip label="New" />}
                  </Press>
                ))}
              </View>
            </Card>
          </Rise>
        ) : null}

        {program.sessions.map((sess, si) => (
          <Rise key={si} i={4 + si} style={{ marginTop: space.xl }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm }}>
              <T v="eyebrow" style={{ color: color.ember }}>{sess.weekday !== null ? WEEKDAY_SHORT[sess.weekday] : `Day ${sess.dayNumber ?? si + 1}`}</T>
              <T v="heading" style={{ flex: 1 }} numberOfLines={1}>{sess.name}</T>
            </View>
            {sess.subtitle ? <T v="small" style={{ marginTop: 2 }}>{sess.subtitle}{sess.estimatedMinutes ? ` · ~${sess.estimatedMinutes} min` : ''}</T> : null}
            <View style={{ marginTop: space.md, gap: 6 }}>
              {sess.exercises.map((ex, ei) => {
                const m = matches.find((x) => x.rowId === `s${si}e${ei}`)
                return <Row key={ei} ex={ex} m={m} kept={!!m && keptRows.has(m.rowId)} onPress={() => m && setPicking(m)} />
              })}
            </View>
            {sess.supersets.length || sess.swaps.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm }}>
                {sess.supersets.map((g, i) => <Chip key={`s${i}`} label={`Superset: ${g.join(' + ')}`} tone="amber" />)}
                {sess.swaps.map((w, i) => <Chip key={`w${i}`} label={`Swap ${w.from} → ${w.to}`} />)}
              </View>
            ) : null}
          </Rise>
        ))}

        <Rise i={10} style={{ marginTop: space.xl }}>
          <Card>
            <T v="heading">Also kept from your plan</T>
            <View style={{ marginTop: space.md, gap: space.sm }}>
              {kept(view).map((k) => (
                <View key={k} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
                  <Icon name="check" size={16} tint={color.sage} />
                  <T v="body">{k}</T>
                </View>
              ))}
            </View>
          </Card>
        </Rise>

        {view.warnings.filter((w) => !/match/i.test(w.path)).length ? (
          <Rise i={11} style={{ marginTop: space.lg }}>
            <Card>
              <T v="heading">Worth a look</T>
              {view.warnings.filter((w) => !/match/i.test(w.path)).map((w, i) => (
                <T key={i} v="small" style={{ marginTop: space.sm }}>• {w.message}</T>
              ))}
            </Card>
          </Rise>
        ) : null}
      </Screen>

      <Animated.View entering={SlideInDown.springify().damping(20)} style={[styles.dock, { paddingBottom: insets.bottom + space.lg }]}>
        {blocking.length ? <T v="small" style={{ marginBottom: space.sm, color: color.amber }}>{blocking[0]}</T> : null}
        {(saveForLater.error ?? dismiss.error) ? <T v="small" style={{ marginBottom: space.sm, color: color.danger }}>{((saveForLater.error ?? dismiss.error) as Error).message}</T> : null}
        <View style={{ gap: space.sm }}>
          <Button label="Start this plan" onPress={() => { setWeek((w) => w ?? importedWeek(program)); setSettingWeek(true) }} disabled={blocking.length > 0 || saveForLater.isPending} icon={<Icon name="calendar" size={18} tint="#140600" />} />
          <Button label="Save for later" kind="secondary" onPress={() => saveForLater.mutate()} loading={saveForLater.isPending} disabled={blocking.length > 0} />
        </View>
      </Animated.View>

      <Sheet
        open={settingWeek}
        onClose={() => setSettingWeek(false)}
        title="How do you train?"
        footer={
          <View style={{ paddingTop: space.md }}>
            {approve.error ? <T v="small" style={{ marginBottom: space.sm, color: color.danger }}>{(approve.error as Error).message}</T> : null}
            <Button label="Start this plan" onPress={() => week && approve.mutate(week)} loading={approve.isPending} icon={<Icon name="spark" size={18} tint="#140600" />} />
          </View>
        }
      >
        <T v="small" style={{ marginBottom: space.lg }}>You can change this any time from the Plan tab.</T>
        {week ? <WeekSetup plan={{ sessions: draftSessions(program) }} value={week} onChange={setWeek} /> : null}
      </Sheet>

      <Picker
        match={picking}
        onClose={() => setPicking(null)}
        onPick={(exerciseId) => {
          if (picking) {
            const rowId = picking.rowId
            if (exerciseId === null) setKeptRows((k) => new Set(k).add(rowId))
            else setKeptRows((k) => { const n = new Set(k); n.delete(rowId); return n })

            if (!(exerciseId === null && picking.status === 'unmatched')) fix.mutate({ rowId, exerciseId })
          }
          setPicking(null)
        }}
      />
    </View>
  )
}

function Row({ ex, m, kept, onPress }: { ex: ParsedExercise; m?: RowMatch; kept: boolean; onPress: () => void }) {
  const status = m?.status ?? 'unmatched'
  const matchedName = m?.candidates.find((c) => c.exerciseId === m.exerciseId)?.name
  const differs = matchedName && matchedName.toLowerCase() !== ex.name.toLowerCase()
  const rest = formatRest(ex.restSeconds)
  return (
    <Press onPress={onPress} haptic="light" style={[styles.row, status === 'suggested' && styles.rowSuggested]}>
      <View style={{ flex: 1 }}>
        <T v="bodyStrong" numberOfLines={1}>{ex.name}</T>
        <T v="small" numberOfLines={1}>
          {ex.sets} × {formatReps(ex)}
          {rest ? ` · ${rest}` : ''}
          {ex.alternatives.length ? ` · or ${ex.alternatives.join(', ')}` : ''}
        </T>
        {differs && status === 'matched' ? <T v="small" style={{ color: color.sage, marginTop: 2 }}>Demo: {matchedName}</T> : null}
        {status === 'suggested' ? <T v="small" style={{ color: color.amber, marginTop: 2 }}>Is this {m?.candidates[0]?.name}?</T> : null}
        {status === 'unmatched' ? <T v="small" style={{ color: kept ? color.sage : color.muted, marginTop: 2 }}>{kept ? 'Kept. Added to your library when you build.' : 'New exercise, added when you build'}</T> : null}
      </View>
      {status === 'matched' ? <Icon name="check" size={18} tint={color.sage} /> : status === 'suggested' ? <Chip label="Confirm" tone="amber" /> : kept ? <Chip label="Kept" tone="sage" /> : <Chip label="New" />}
    </Press>
  )
}

function Picker({ match, onClose, onPick }: { match: RowMatch | null; onClose: () => void; onPick: (id: string | null) => void }) {
  const insets = useSafeAreaInsets()
  const [q, setQ] = useState('')
  const search = useQuery({ queryKey: ['exercises', q], queryFn: () => api.searchExercises(q), enabled: !!match && q.trim().length > 1 })
  const options = useMemo(() => {
    if (q.trim().length > 1) return (search.data ?? []).map((e) => ({ exerciseId: e.id, name: e.name, score: 0 }))
    return match?.candidates ?? []
  }, [q, search.data, match])

  return (
    <Modal visible={!!match} transparent animationType="fade" onRequestClose={onClose}>
      <Press haptic={null} onPress={onClose} style={styles.scrim} accessibilityLabel="Close" />
      <Animated.View entering={SlideInDown.springify().damping(20)} style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.grabber} />
        <T v="eyebrow">Your plan says</T>
        <T v="title" style={{ marginTop: 4 }}>{match?.writtenName}</T>
        {match?.status === 'unmatched' ? <T v="small" style={{ marginTop: space.sm }}>No demo in the library yet. Keep it and Steady adds it as your own exercise, or pick a close match below.</T> : null}
        <TextInput value={q} onChangeText={setQ} placeholder="Search the library" placeholderTextColor={color.faint} style={styles.search} autoCorrect={false} />
        <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
          {options.map((c) => (
            <Press key={c.exerciseId} onPress={() => onPick(c.exerciseId)} style={[styles.option, c.exerciseId === match?.exerciseId && { borderColor: color.ember }]}>
              <T v="bodyStrong" style={{ flex: 1 }}>{c.name}</T>
              {c.score ? <T v="small">{Math.round(c.score * 100)}%</T> : null}
            </Press>
          ))}
          <Press onPress={() => onPick(null)} haptic="success" style={[styles.option, match?.status === 'unmatched' && { borderColor: color.sage }]}>
            <T v="bodyStrong" style={{ flex: 1, color: match?.status === 'unmatched' ? color.chalk : color.muted }}>Keep "{match?.writtenName}" as my own exercise</T>
          </Press>
        </ScrollView>
      </Animated.View>
    </Modal>
  )
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: 'sage' | 'amber' }) {
  return (
    <View style={styles.stat}>
      <T v="numberSmall" style={{ fontSize: 26, lineHeight: 30, color: tone === 'sage' ? color.sage : tone === 'amber' ? color.amber : color.chalk }}>{value}</T>
      <T v="small" style={{ fontSize: 12 }}>{label}</T>
    </View>
  )
}

function kept(view: ImportView) {
  const p = view.draft!.program
  const g = p.guidance
  return [
    g.warmup.length ? `Warm-up, ${g.warmup.length} steps` : null,
    g.dailyTargets.length ? `${g.dailyTargets.length} daily targets` : null,
    p.progression ? 'Progression rules' : null,
    p.milestones.length ? `${p.milestones.length} milestones` : null,
    g.checkIn ? `Check-in every ${g.checkIn.everyWeeks ?? 'few'} weeks` : null,
    g.supplements.length ? `${g.supplements.length} supplements` : null,
    g.notes.length ? g.notes.map((n) => n.title).join(', ') : null,
    p.restWeekdays.length ? `${p.restWeekdays.length} rest days` : null,
  ].filter(Boolean) as string[]
}

function draftSessions(program: ParsedProgram) {
  const training = program.sessions.map((s, i) => ({
    id: `s${i}`,
    name: s.name,
    dayIndex: i,
    kind: 'TRAINING' as const,
    weekday: s.weekday,
  }))
  const rest = program.restWeekdays.map((d, i) => ({
    id: `r${i}`,
    name: 'Rest',
    dayIndex: training.length + i,
    kind: 'REST' as const,
    weekday: d,
  }))
  return [...training, ...rest]
}

function importedWeek(program: ParsedProgram): WeekChoice {
  const trainingDays = program.sessions.map((s) => s.weekday).filter((d): d is Weekday => d !== null)
  return { mode: 'FIXED', weekStartsOn: 0, trainingDays }
}

function sameAsImported(choice: WeekChoice, program: ParsedProgram | undefined) {
  if (!program) return false
  const imported = importedWeek(program)
  return (
    choice.mode === 'FIXED' &&
    choice.weekStartsOn === 0 &&
    imported.trainingDays.length === program.sessions.length &&
    choice.trainingDays.length === imported.trainingDays.length &&
    imported.trainingDays.every((d) => choice.trainingDays.includes(d))
  )
}

function Dismissed({ onUndo, undoing, error, onDone }: { onUndo: () => void; undoing: boolean; error: Error | null; onDone: () => void }) {
  // Leave on its own after a few seconds unless the person undoes it.
  useEffect(() => {
    if (undoing || error) return
    const t = setTimeout(onDone, 3500)
    return () => clearTimeout(t)
  }, [undoing, error, onDone])
  return (
    <Animated.View entering={FadeIn} style={{ flex: 1, backgroundColor: color.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
      <T v="title" style={{ textAlign: 'center' }}>Plan dismissed.</T>
      <T v="body" style={{ color: color.muted, marginTop: space.sm, textAlign: 'center' }}>Your current plan is unchanged.</T>
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.md, textAlign: 'center' }}>{error.message}</T> : null}
      <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.xl }}>
        <Button label="Undo" kind="secondary" loading={undoing} onPress={onUndo} />
        <Button label="Done" onPress={onDone} />
      </View>
    </Animated.View>
  )
}

function Built({ name, saved }: { name: string; saved?: boolean }) {
  return (
    <Animated.View entering={FadeIn} style={{ flex: 1, backgroundColor: color.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
      <Animated.View entering={ZoomIn.springify().damping(11)} style={styles.badge}>
        <Icon name="check" size={46} tint="#0A0A0B" strokeWidth={3} />
      </Animated.View>
      <T v="title" style={{ marginTop: space.xl, textAlign: 'center' }}>{saved ? `${name} is saved.` : `${name} is ready.`}</T>
      <T v="body" style={{ color: color.muted, marginTop: space.sm, textAlign: 'center' }}>{saved ? 'Your current plan carries on. Start this one from your plans whenever you want.' : 'Your week is mapped. See you in the gym.'}</T>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  dismiss: { height: 44, paddingHorizontal: space.sm, alignItems: 'center', justifyContent: 'center' },
  stats: { flexDirection: 'row', gap: space.sm, marginTop: space.xl },
  stat: { flex: 1, backgroundColor: color.surface, borderRadius: radius.md, padding: space.md, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  week: { flexDirection: 'row', marginTop: space.xl },
  weekDot: { height: 34, alignSelf: 'stretch', marginHorizontal: 2, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  weekDotOn: { backgroundColor: color.raised, borderColor: color.lineStrong },
  banner: { flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, borderRadius: radius.sm, marginTop: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.sm, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  rowSuggested: { borderColor: '#F4C15D66', backgroundColor: '#1A170F' },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.xl, paddingTop: space.lg, backgroundColor: '#0A0A0BF2', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: color.overlay },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: color.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: space.xl },
  grabber: { width: 40, height: 4, borderRadius: 2, backgroundColor: color.lineStrong, alignSelf: 'center', marginBottom: space.lg },
  search: { height: 48, borderRadius: radius.sm, backgroundColor: color.raised, paddingHorizontal: space.lg, color: color.chalk, fontFamily: font.medium, fontSize: 15, marginVertical: space.lg },
  option: { flexDirection: 'row', alignItems: 'center', padding: space.lg, borderRadius: radius.sm, borderWidth: 1, borderColor: color.line, marginBottom: space.sm },
  badge: { width: 96, height: 96, borderRadius: 48, backgroundColor: color.sage, alignItems: 'center', justifyContent: 'center' },
})

function StillReading({ name, onLeave }: { name: string | null; onLeave: () => void }) {
  return (
    <Screen bar={<TopBar icon="close" onBack={onLeave} />}>
      <View style={{ paddingTop: space.xxl, alignItems: 'center', gap: space.md }}>
        <ActivityIndicator color={color.ember} />
        <T v="heading" style={{ textAlign: 'center' }}>Still reading {name ?? 'your plan'}</T>
        <T v="body" style={{ color: color.muted, textAlign: 'center' }}>This page fills in by itself. You can leave; the plan waits here when it’s ready.</T>
      </View>
    </Screen>
  )
}
