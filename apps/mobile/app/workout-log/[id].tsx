import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Sheet } from '../../components/edit'
import { TopBar } from '../../components/TopBar'
import { Button, Card, ErrorState, Press, Rise, Screen, Spinner, T } from '../../components/ui'
import { api, newIdempotencyKey } from '../../lib/api'
import { keys, useMe, useWorkoutDetail } from '../../lib/queries'
import { color, radius, space } from '../../lib/theme'
import { fromKg } from '../../lib/units'

/** One finished workout, set by set. */
export default function WorkoutLog() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const u = kg ? 'kg' : 'lb'
  const { data, isLoading, error, refetch } = useWorkoutDetail(id)
  const router = useRouter()
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  // One key per open sheet, so a retried tap can't delete twice.
  const [key, setKey] = useState(newIdempotencyKey)
  const remove = useMutation({
    mutationFn: () => api.deleteWorkout(id, key),
    onSuccess: () => {
      setConfirm(false)
      router.back()
      void qc.invalidateQueries({ queryKey: ['progress'] })
      void qc.invalidateQueries({ queryKey: ['history'] })
      void qc.invalidateQueries({ queryKey: keys.context })
    },
  })

  if (isLoading) return <Spinner />
  if (!data) return <Screen bar={<TopBar title="Workout" />}><ErrorState message={(error as Error)?.message ?? 'Workout not found.'} onRetry={() => void refetch()} /></Screen>

  const when = new Date(data.startedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: data.timeZone ?? undefined })
  const sets = data.exercises.reduce((n, e) => n + e.sets.filter((s) => s && s.status !== 'skipped').length, 0)
  const weight = (w: number) => (w > 0 ? `${fromKg(w, kg)} ${u}` : 'BW')

  return (
    <Screen bar={<TopBar title={data.sessionName} />}>
      <Rise i={0}>
        <T v="eyebrow">{when}</T>
        <T v="title" style={{ marginTop: space.sm }}>{data.sessionName}</T>
        <T v="small" style={{ marginTop: 4 }}>
          {sets} sets{data.minutes ? ` · ${data.minutes} min` : ''}{data.feeling ? ` · felt ${data.feeling === 'RIGHT' ? 'just right' : data.feeling.toLowerCase()}` : ''}
        </T>
      </Rise>
      <Rise i={1} style={{ marginTop: space.xl, gap: space.md }}>
        {data.exercises.map((e) => (
          <Card key={e.exerciseId}>
            <T v="bodyStrong">{e.name}</T>
            <View style={styles.sets}>
              {e.extraSets.filter((x) => x.kind === 'warmup').map((x, i) => (
                <View key={`w${i}`} style={[styles.pill, styles.extra]}>
                  <T v="small">Warm-up</T>
                  <T v="numberSmall">{weight(x.weightKg)} × {x.reps}</T>
                </View>
              ))}
              {e.sets.map((s, i) =>
                s ? (
                  <View key={i} style={[styles.pill, s.status === 'skipped' && { opacity: 0.4 }]}>
                    <T v="small">Set {i + 1}{s.rir !== undefined ? ` · ${s.rir === 3 ? '3+' : s.rir} left` : ''}</T>
                    <T v="numberSmall">{s.status === 'skipped' ? 'Skipped' : `${weight(s.weightKg)} × ${s.reps}`}</T>
                  </View>
                ) : null,
              )}
              {e.extraSets.filter((x) => x.kind === 'drop').map((x, i) => (
                <View key={`d${i}`} style={[styles.pill, styles.extra]}>
                  <T v="small">Drop set</T>
                  <T v="numberSmall">{weight(x.weightKg)} × {x.reps}</T>
                </View>
              ))}
            </View>
          </Card>
        ))}
        {data.exercises.length === 0 ? <T v="body" style={{ color: color.muted }}>No sets were logged in this workout.</T> : null}
      </Rise>
      <Press onPress={() => { setKey(newIdempotencyKey()); remove.reset(); setConfirm(true) }} accessibilityLabel="Delete this workout" style={styles.delete}>
        <T v="small" style={{ color: color.danger }}>Delete workout</T>
      </Press>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Delete this workout?">
        <View style={{ gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>Its {sets} sets come out of your history, your weekly count and your lift charts.</T>
          <Button label="Delete workout" loading={remove.isPending} onPress={() => remove.mutate()} />
          <Button label="Cancel" kind="secondary" onPress={() => setConfirm(false)} />
          {remove.error ? <T v="small" style={{ color: color.danger }}>{(remove.error as Error).message}</T> : null}
        </View>
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  sets: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  pill: { paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.sm, backgroundColor: color.raised, gap: 2, minWidth: 96 },
  delete: { alignSelf: 'center', padding: space.md, marginTop: space.xl },
  extra: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
})
