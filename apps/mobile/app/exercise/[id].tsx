import { useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import { Sparkline } from '../../components/Sparkline'
import { TopBar } from '../../components/TopBar'
import { WatchButton } from '../../components/WatchButton'
import { ErrorState, Screen, Spinner, T } from '../../components/ui'
import { bestEver, liftSessions } from '../../lib/lift-stats'
import { useHasPro } from '../../lib/pro'
import { useExerciseHistory, useMe, useToolContext, useWatched } from '../../lib/queries'
import { color, radius, space } from '../../lib/theme'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/** One lift over time: its trend, best set, estimated 1RM, and every session. */
export default function ExerciseHistory() {
  const { id, name: nameParam } = useLocalSearchParams<{ id: string; name?: string }>()
  const { width } = useWindowDimensions()
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const u = kg ? 'kg' : 'lb'
  const plan = useToolContext().data?.activePlan
  const name = nameParam ?? plan?.sessions.flatMap((s) => s.exercises).find((e) => e.exerciseId === id)?.exercise.name ?? 'Exercise'
  const history = useExerciseHistory(id ? [id] : [])
  const sessions = useMemo(() => liftSessions(history.data?.[id ?? ''] ?? [], kg), [history.data, id, kg])
  const best = bestEver(sessions)
  const latest = sessions.at(-1)
  const trend = sessions.map((s) => s.best.e1rm ?? s.weight)
  const loaded = sessions.some((s) => s.weight > 0)
  const watching = useWatched().some((w) => w.exerciseId === id)
  const hasPro = useHasPro()
  const [watchError, setWatchError] = useState<string | null>(null)

  return (
    <Screen bar={<TopBar title={name} right={id ? <WatchButton lift={{ exerciseId: id, name }} onError={setWatchError} /> : undefined} />}>
      {watchError ? <T v="small" style={{ color: color.danger, marginBottom: space.md }}>{watchError}</T> : null}
      <WatchNote watching={watching} hasPro={hasPro} />
      {history.isLoading ? (
        <Spinner />
      ) : history.error ? (
        <ErrorState message={(history.error as Error).message} onRetry={() => void history.refetch()} />
      ) : !latest ? (
        <View style={{ marginTop: space.xl, gap: space.sm }}>
          <T v="title">{name}</T>
          <T v="body" style={{ color: color.muted }}>No sessions yet. Log this lift once and its history starts here.</T>
        </View>
      ) : (
        <>
          <T v="eyebrow">{loaded ? 'Working weight' : 'Last session'}</T>
          <T v="number" style={{ marginTop: 4 }}>
            {loaded ? `${latest.weight} ${u}` : `${latest.sets.map((s) => s.reps).join('/')} reps`}
          </T>
          <T v="small" style={{ marginTop: 2 }}>{day(latest.date)} · {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}</T>

          {trend.length >= 2 ? (
            <View style={styles.chart} accessibilityLabel={`Trend over ${trend.length} sessions, from ${trend[0]} to ${trend.at(-1)}`}>
              <Sparkline values={trend} width={width - space.xl * 2 - space.lg * 2} height={96} />
              <T v="small" style={{ marginTop: space.sm }}>{loaded ? 'Estimated 1RM per session' : 'Reps per session'}</T>
            </View>
          ) : null}

          {best && loaded ? (
            <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.lg }}>
              <View style={styles.tile}>
                <T v="title">{best.weight} × {best.reps}</T>
                <T v="small">Best set · {day(best.date)}</T>
              </View>
              <View style={styles.tile}>
                <T v="title">{best.e1rm != null ? `${Math.round(best.e1rm)} ${u}` : '–'}</T>
                <T v="small">Estimated 1RM</T>
              </View>
            </View>
          ) : null}

          <T v="heading" style={{ marginTop: space.xl }}>Sessions</T>
          <View style={{ marginTop: space.sm }}>
            {[...sessions].reverse().map((s) => (
              <View key={s.workoutId} style={styles.row}>
                <T v="body" style={{ width: 110, color: color.muted }}>{day(s.date)}</T>
                <T v="body" style={{ flex: 1 }} numberOfLines={2}>
                  {s.sets.map((x) => (x.weight > 0 ? `${x.weight}×${x.reps}` : `${x.reps}`)).join('  ')}
                </T>
              </View>
            ))}
          </View>
        </>
      )}
    </Screen>
  )
}

function WatchNote({ watching, hasPro }: { watching: boolean; hasPro: boolean }) {
  if (!watching) return null
  return (
    <View style={styles.note}>
      <T v="small" style={{ color: color.text }}>
        {hasPro
          ? 'Steady is watching this lift. On days it’s in your session, the Today line leads with it, and your weekly letter follows it week over week.'
          : 'Watching: it sits at the top of Your lifts. With Steady Pro, the Today line and weekly letter follow it too.'}
      </T>
    </View>
  )
}

const styles = StyleSheet.create({
  note: { marginBottom: space.lg, padding: space.md, borderRadius: radius.sm, backgroundColor: color.emberSoft },
  chart: { marginTop: space.xl, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface },
  tile: { flex: 1, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, gap: 4 },
  row: { flexDirection: 'row', paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
})
