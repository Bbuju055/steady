import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { Icon, type IconName } from '../../components/Icon'
import { Sparkline } from '../../components/Sparkline'
import { Button, Card, ErrorState, Press, Rise, Screen, Spinner, T } from '../../components/ui'
import type { WorkoutSummary } from '../../lib/api'
import { liftSessions, type LiftSession } from '../../lib/lift-stats'
import { liftChange, newBests, percentChange, weekCounts, weekTotals } from '../../lib/progress-stats'
import { useBodyWeightTrend, useCheckIns, useExerciseHistory, useMe, usePhotoUrls, useProgress, useToolContext, useWatched } from '../../lib/queries'
import { useOpenPro } from '../../lib/pro'
import { displayName } from '../../lib/session-helpers'
import { color, radius, space } from '../../lib/theme'
import { fromKg } from '../../lib/units'
import { useLetterSummary } from '../../lib/week-read'

/** A day as it was where it happened, when the zone is known. */
const shortDay = (iso: string, timeZone?: string | null) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: timeZone ?? undefined })
const SESSIONS_SHOWN = 5
const compact = (n: number) => (n >= 10_000 ? `${Math.round(n / 100) / 10}k` : String(Math.round(n)))

export default function Progress() {
  const router = useRouter()
  const [allSessions, setAllSessions] = useState(false)
  const context = useToolContext()
  const progress = useProgress()
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const u = kg ? 'kg' : 'lb'
  const plan = context.data?.activePlan ?? null

  const exercises = useMemo(() => {
    const seen = new Map<string, string>()
    for (const s of plan?.sessions ?? []) for (const e of s.exercises) if (!seen.has(e.exerciseId)) seen.set(e.exerciseId, displayName(e))
    return [...seen]
  }, [plan])
  const history = useExerciseHistory(exercises.map(([id]) => id))
  const watched = useWatched()

  const lifts = useMemo(() => {
    const order = watched.map((w) => w.exerciseId)
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
    return exercises
      .map(([exerciseId, name]) => ({ exerciseId, name, sessions: liftSessions(history.data?.[exerciseId] ?? [], kg), watching: order.includes(exerciseId) }))
      .filter((l) => l.sessions.length || l.watching)
      .sort((a, b) => rank(a.exerciseId) - rank(b.exerciseId) || (b.sessions.at(-1)?.date ?? '').localeCompare(a.sessions.at(-1)?.date ?? ''))
  }, [exercises, history.data, kg, watched])

  if (progress.isLoading || context.isLoading) return <Spinner />
  if (progress.error || !progress.data) {
    return <Screen><ErrorState message={(progress.error as Error)?.message ?? 'Could not load your progress.'} onRetry={() => void progress.refetch()} /></Screen>
  }

  const { totals, workouts } = progress.data
  if (totals.workouts === 0) {
    const next = context.data?.nextSession ?? null
    return <Empty hasNext={!!next} onStart={() => (next ? router.push(`/workout/${next.id}`) : router.push('/(tabs)/plan'))} />
  }

  const now = new Date()
  const planned = plan?.daysPerWeek ?? 0
  const week = weekTotals(workouts, plan?.weekStartsOn, now)
  const weeks = weekCounts(workouts, plan?.weekStartsOn, now)
  const change = percentChange(week.thisWeek.volumeKg, week.lastWeek.volumeKg)
  const bests = newBests(lifts, now)

  return (
    <Screen>
      <Rise i={0}>
        <T v="eyebrow">{plan ? `Progress · Week ${plan.currentWeek} of ${plan.weeksTotal}` : 'Progress'}</T>
        <T v="title" style={{ marginTop: space.sm }}>
          {planned ? `${week.thisWeek.sessions} of ${planned} this week` : `${week.thisWeek.sessions} this week`}
        </T>
        {planned ? (
          <View style={styles.dots} accessibilityLabel={`${week.thisWeek.sessions} of ${planned} sessions done this week`}>
            {Array.from({ length: planned }, (_, i) => (
              <View key={i} style={[styles.dot, i < week.thisWeek.sessions ? styles.dotDone : i === week.thisWeek.sessions && styles.dotNext]}>
                {i < week.thisWeek.sessions ? <Icon name="check" size={14} tint={color.bg} strokeWidth={2.6} /> : null}
              </View>
            ))}
          </View>
        ) : null}
      </Rise>

      <Rise i={1} style={{ flexDirection: 'row', gap: space.md, marginTop: space.xl }}>
        <Tile value={String(week.thisWeek.sets)} label="sets" />
        <Tile value={compact(fromKg(week.thisWeek.volumeKg, kg))} label={`${u} moved`} />
        <Tile value={change == null ? '–' : `${change > 0 ? '+' : ''}${change}%`} label="vs last week" tone={change == null ? undefined : change >= 0 ? color.sage : color.amber} />
      </Rise>

      <Rise i={2} style={{ marginTop: space.lg }}>
        <Card>
          <T v="heading">Last 8 weeks</T>
          <View style={styles.weeks}>
            {weeks.map((w, i) => {
              const full = planned ? Math.min(1, w.count / planned) : w.count ? 1 : 0
              const isNow = i === weeks.length - 1
              return (
                <View key={w.start.toISOString()} style={styles.weekCol} accessibilityLabel={`Week of ${w.start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${w.count} sessions`}>
                  <View style={styles.weekTrack}>
                    <Animated.View entering={FadeIn.delay(100 + i * 40)} style={[styles.weekFill, { height: `${full * 100}%`, backgroundColor: isNow ? color.ember : color.sage }]} />
                  </View>
                  <T v="small" style={{ fontSize: 11, color: isNow ? color.chalk : color.faint }}>{w.count}</T>
                </View>
              )
            })}
          </View>
          <T v="small" style={{ marginTop: space.md }}>
            All time: {totals.workouts} {totals.workouts === 1 ? 'workout' : 'workouts'} · {totals.sets.toLocaleString()} sets · {compact(fromKg(totals.volumeKg, kg))} {u}
          </T>
        </Card>
      </Rise>

      {bests.length ? (
        <Rise i={3} style={{ marginTop: space.lg }}>
          <Card>
            <T v="heading">New bests</T>
            <View style={{ marginTop: space.sm }}>
              {bests.map((b, i) => (
                <Press key={b.exerciseId} onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: b.exerciseId, name: b.name } })} accessibilityLabel={`${b.name}: new best, ${b.weight} for ${b.reps}`} style={[styles.row, i === bests.length - 1 && styles.rowLast]}>
                  <Icon name="spark" size={18} tint={color.ember} />
                  <View style={{ flex: 1 }}>
                    <T v="bodyStrong" numberOfLines={1}>{b.name}</T>
                    <T v="small">Est. 1RM {Math.round(b.e1rm)} {u} · {shortDay(b.date)}</T>
                  </View>
                  <T v="numberSmall" style={{ color: color.ember }}>{b.weight} × {b.reps}</T>
                </Press>
              ))}
            </View>
          </Card>
        </Rise>
      ) : null}

      <Rise i={4} style={{ marginTop: space.lg }}>
        <Card>
          <T v="heading">Your lifts</T>
          {history.isLoading ? (
            <T v="small" style={{ marginTop: space.sm }}>Loading…</T>
          ) : history.error ? (
            <T v="small" style={{ marginTop: space.sm, color: color.danger }}>{(history.error as Error).message}</T>
          ) : lifts.length === 0 ? (
            <T v="body" style={{ color: color.muted, marginTop: space.sm }}>Each lift in your plan shows its trend here once you've logged it.</T>
          ) : (
            <View style={{ marginTop: space.sm }}>
              {lifts.map((l, i) => (
                <LiftRow key={l.exerciseId} name={l.name} sessions={l.sessions} unit={u} watching={l.watching} last={i === lifts.length - 1} onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: l.exerciseId, name: l.name } })} />
              ))}
            </View>
          )}
        </Card>
      </Rise>

      <BodyWeight kg={kg} />

      <CheckInsCard kg={kg} context={context.data} />

      <Rise i={6} style={{ marginTop: space.lg }}>
        <Card>
          <T v="heading">Sessions</T>
          {workouts.length === 0 ? (
            <T v="body" style={{ color: color.muted, marginTop: space.sm }}>Nothing in the last 8 weeks.</T>
          ) : (
            <View style={{ marginTop: space.sm }}>
              {(allSessions ? workouts : workouts.slice(0, SESSIONS_SHOWN)).map((w, i, shown) => (
                <SessionRow key={w.id} workout={w} last={i === shown.length - 1} onPress={() => router.push(`/workout-log/${w.id}`)} />
              ))}
              {workouts.length > SESSIONS_SHOWN ? (
                <Press onPress={() => setAllSessions((v) => !v)} accessibilityLabel={allSessions ? 'Show fewer sessions' : 'Show all sessions'} style={styles.more}>
                  <T v="small" style={{ color: color.chalk }}>{allSessions ? 'Show fewer' : `Show all ${workouts.length}`}</T>
                </Press>
              ) : null}
            </View>
          )}
        </Card>
      </Rise>
    </Screen>
  )
}

function Empty({ onStart, hasNext }: { onStart: () => void; hasNext: boolean }) {
  const rows: [IconName, string, string][] = [
    ['calendar', 'Your week', 'Each planned day fills in as you train'],
    ['spark', 'New bests', 'Records show up the moment you beat them'],
    ['progress', 'Every lift', 'Trends and estimated 1RM for each exercise'],
  ]
  return (
    <Screen>
      <Rise i={0}>
        <T v="eyebrow">Progress</T>
        <T v="display" style={{ marginTop: space.sm }}>Your progress{'\n'}starts here.</T>
        <T v="body" style={{ color: color.muted, marginTop: space.md }}>Finish your first workout and this page fills with your week, your records and every lift's trend.</T>
      </Rise>
      <Rise i={1} style={{ marginTop: space.xl, gap: space.md }}>
        {rows.map(([icon, title, text]) => (
          <View key={title} style={styles.preview}>
            <View style={styles.previewIcon}><Icon name={icon} size={18} tint={color.ember} /></View>
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">{title}</T>
              <T v="small">{text}</T>
            </View>
          </View>
        ))}
        <Button label={hasNext ? "Start today's workout" : 'Open your plan'} style={{ marginTop: space.md }} onPress={onStart} icon={<Icon name={hasNext ? 'play' : 'plan'} size={16} tint="#140600" />} />
      </Rise>
    </Screen>
  )
}

function LiftRow({ name, sessions, unit, watching, last, onPress }: { name: string; sessions: LiftSession[]; unit: string; watching: boolean; last: boolean; onPress: () => void }) {
  const latest = sessions.at(-1)
  const delta = latest ? liftChange(sessions, new Date()) : null
  return (
    <Press onPress={onPress} accessibilityLabel={`${name} history${watching ? ', watching' : ''}`} style={[styles.row, last && styles.rowLast]}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {watching ? <Icon name="eye" size={14} tint={color.ember} strokeWidth={2} /> : null}
          <T v="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>{name}</T>
        </View>
        {!latest ? (
          <T v="small">Watching · not logged yet</T>
        ) : delta ? (
          <T v="small" style={{ color: delta > 0 ? color.sage : color.amber }}>{delta > 0 ? '+' : ''}{delta} {unit} in 4 weeks</T>
        ) : (
          <T v="small">{sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}</T>
        )}
      </View>
      {sessions.length ? <Sparkline values={sessions.map((x) => x.best.e1rm ?? x.weight)} width={56} height={22} /> : null}
      <T v="numberSmall" style={{ minWidth: 64, textAlign: 'right' }}>{!latest ? '' : latest.weight > 0 ? `${latest.weight} ${unit}` : `${latest.best.reps} reps`}</T>
      <Icon name="chevron" size={16} tint={color.faint} />
    </Press>
  )
}

function SessionRow({ workout: w, last, onPress }: { workout: WorkoutSummary; last: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityLabel={`${w.sessionName}, ${shortDay(w.startedAt, w.timeZone)}. Open the sets.`} style={[styles.row, last && styles.rowLast]}>
      <View style={{ flex: 1 }}>
        <T v="bodyStrong" numberOfLines={1}>{w.sessionName}</T>
        <T v="small">
          {shortDay(w.startedAt, w.timeZone)} · {w.sets} sets · {w.minutes} min
        </T>
      </View>
      {w.feeling ? <T v="small" style={{ color: w.feeling === 'HARD' ? color.amber : color.muted }}>{w.feeling === 'RIGHT' ? 'Just right' : w.feeling === 'EASY' ? 'Easy' : 'Hard'}</T> : null}
      <Icon name="chevron" size={16} tint={color.faint} />
    </Press>
  )
}

function CheckInsCard({ kg, context }: { kg: boolean; context: Parameters<typeof useLetterSummary>[0] }) {
  const router = useRouter()
  const openPro = useOpenPro()
  const list = useCheckIns()
  const letter = useLetterSummary(context, kg ? 'KG' : 'LBS')
  const latest = list.data?.[0]
  const urls = usePhotoUrls(latest?.photoPaths ?? [])
  if (list.isLoading || list.error) return null
  const daysSince = latest ? Math.floor((Date.now() - new Date(latest.date).getTime()) / 86_400_000) : null
  const due = daysSince == null || daysSince >= 7
  return (
    <Rise i={5} style={{ marginTop: space.lg }}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <T v="heading" style={{ flex: 1 }}>Check-ins</T>
          {latest ? (
            <Press onPress={() => router.push('/check-ins')} accessibilityLabel="See all check-ins" style={{ padding: space.xs }}>
              <T v="small" style={{ color: color.chalk }}>See all</T>
            </Press>
          ) : null}
        </View>
        {latest ? (
          <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.sm, alignItems: 'center' }}>
            {latest.photoPaths[0] && urls.data?.[latest.photoPaths[0]] ? <Image source={{ uri: urls.data[latest.photoPaths[0]] }} style={styles.checkThumb} resizeMode="cover" /> : null}
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">{new Date(latest.date).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}</T>
              <T v="small">{[latest.bodyWeightKg != null ? `${fromKg(latest.bodyWeightKg, kg)} ${kg ? 'kg' : 'lb'}` : '', latest.photoPaths.length ? `${latest.photoPaths.length} photo${latest.photoPaths.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Note'}</T>
            </View>
          </View>
        ) : (
          <T v="small" style={{ marginTop: 4 }}>Once a week: your weight, a few photos and a note. Only you can see them.</T>
        )}
        {letter ? (
          <Button label="Read last week’s letter" kind="secondary" style={{ marginTop: space.md }} onPress={() => openPro('/letter', 'letter')} icon={<Icon name="doc" size={16} />} />
        ) : due ? (
          <Button label={latest ? 'Time for this week’s check-in' : 'Check in'} kind="secondary" style={{ marginTop: space.md }} onPress={() => router.push('/check-in')} icon={<Icon name="camera" size={16} />} />
        ) : null}
      </Card>
    </Rise>
  )
}

function BodyWeight({ kg }: { kg: boolean }) {
  const trend = useBodyWeightTrend(kg)
  const points = trend.data ?? []
  if (!points.length) return null
  const latest = points.at(-1)!
  const diff = Math.round((latest.value - points[0].value) * 10) / 10
  return (
    <Rise i={5} style={{ marginTop: space.lg }}>
      <Card>
        <T v="heading">Body weight</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm, gap: space.md }}>
          <View style={{ flex: 1 }}>
            <T v="numberSmall" style={{ fontSize: 26, lineHeight: 30 }}>{latest.value} {kg ? 'kg' : 'lb'}</T>
            <T v="small">{points.length > 1 && diff !== 0 ? `${diff > 0 ? '+' : ''}${diff} ${kg ? 'kg' : 'lb'} in 4 weeks · ` : ''}Apple Health</T>
          </View>
          <Sparkline values={points.map((p) => p.value)} width={96} height={32} stroke={color.sage} />
        </View>
      </Card>
    </Rise>
  )
}

function Tile({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <View style={styles.tile}>
      <T v="numberSmall" style={{ fontSize: 24, lineHeight: 28, color: tone ?? color.chalk }} numberOfLines={1} adjustsFontSizeToFit>{value}</T>
      <T v="small" style={{ fontSize: 12 }}>{label}</T>
    </View>
  )
}

const styles = StyleSheet.create({
  dots: { flexDirection: 'row', gap: space.sm, marginTop: space.lg },
  dot: { width: 36, height: 36, borderRadius: 18, borderWidth: 1.5, borderColor: color.line, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: color.sage, borderColor: color.sage },
  dotNext: { borderColor: color.ember },
  tile: { flex: 1, backgroundColor: color.surface, borderRadius: radius.md, padding: space.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, gap: 2 },
  weeks: { flexDirection: 'row', gap: space.sm, marginTop: space.lg, height: 96 },
  weekCol: { flex: 1, alignItems: 'center', gap: 6 },
  weekTrack: { flex: 1, width: '100%', borderRadius: 6, backgroundColor: color.raised, justifyContent: 'flex-end', overflow: 'hidden' },
  weekFill: { width: '100%', borderRadius: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  rowLast: { borderBottomWidth: 0 },
  more: { alignSelf: 'center', paddingVertical: space.md, paddingHorizontal: space.lg },
  checkThumb: { width: 54, height: 72, borderRadius: radius.sm, backgroundColor: color.raised },
  preview: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface },
  previewIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center' },
})
