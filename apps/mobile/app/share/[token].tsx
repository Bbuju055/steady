import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Icon } from '../../components/Icon'
import { TopBar } from '../../components/TopBar'
import { Button, Card, ErrorState, Rise, Screen, Spinner, T } from '../../components/ui'
import { api, type SharedPlan } from '../../lib/api'
import { keys } from '../../lib/queries'
import { color, space } from '../../lib/theme'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function reps(e: SharedPlan['sessions'][number]['exercises'][number]) {
  const r = e.amrap ? 'max reps' : e.repsMin === e.repsMax ? `${e.repsMax}` : `${e.repsMin}–${e.repsMax}`
  return `${e.sets} × ${r}${e.perSide ? ' / side' : ''}`
}

/** A plan someone shared: look through it, then copy it into your own plans. */
export default function SharedPlanScreen() {
  const { token } = useLocalSearchParams<{ token: string }>()
  const router = useRouter()
  const qc = useQueryClient()
  const plan = useQuery({ queryKey: ['shared', token], queryFn: () => api.sharedPlan(token!), enabled: !!token, retry: false })
  const copy = useMutation({
    mutationFn: () => api.copySharedPlan(token!),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: keys.context })
      await qc.invalidateQueries({ queryKey: ['plans'] })
      router.replace('/(tabs)/plan')
    },
  })

  if (plan.isLoading) return <Spinner />
  if (plan.error || !plan.data) {
    return (
      <Screen bar={<TopBar title="Shared plan" />}>
        <ErrorState message={(plan.error as Error)?.message ?? 'This link isn’t available.'} />
      </Screen>
    )
  }

  const p = plan.data
  return (
    <Screen bar={<TopBar title="Shared plan" />} bottomInset={160}>
      <Rise i={0}>
        <T v="eyebrow" style={{ color: color.ember }}>Shared with you</T>
        <T v="title" style={{ marginTop: space.sm }}>{p.name}</T>
        <T v="small" style={{ marginTop: 4 }}>
          {p.daysPerWeek} days a week · {p.weeksTotal} weeks{p.goal ? ` · ${p.goal}` : ''}
        </T>
      </Rise>
      <Rise i={1} style={{ marginTop: space.xl, gap: space.md }}>
        {p.sessions.map((s, i) => (
          <Card key={`${s.name}-${i}`} style={s.kind === 'REST' ? { opacity: 0.6 } : undefined}>
            <T v="small">{[p.scheduleMode === 'FIXED' && s.weekday != null ? WEEKDAYS[s.weekday] : `Day ${i + 1}`, s.estimatedMinutes ? `${s.estimatedMinutes} min` : ''].filter(Boolean).join(' · ')}</T>
            <T v="heading" style={{ marginTop: 2 }}>{s.name}</T>
            {s.exercises.map((e, j) => (
              <View key={`${e.name}-${j}`} style={[styles.row, j === 0 && { borderTopWidth: 0 }]}>
                <T v="body" style={{ flex: 1 }} numberOfLines={1}>{e.name}</T>
                <T v="numberSmall" style={{ color: color.muted }}>{reps(e)}</T>
              </View>
            ))}
          </Card>
        ))}
      </Rise>
      <Rise i={2} style={{ marginTop: space.xl, gap: space.sm }}>
        <Button label="Copy to my plans" loading={copy.isPending} onPress={() => copy.mutate()} icon={<Icon name="plus" size={16} tint="#140600" />} />
        <T v="small" style={{ textAlign: 'center' }}>It becomes your current plan. Your other plans are kept, and you can switch back any time.</T>
        {copy.error ? <T v="small" style={{ color: color.danger, textAlign: 'center' }}>{(copy.error as Error).message}</T> : null}
        {copy.data?.skipped ? <T v="small" style={{ textAlign: 'center' }}>{copy.data.skipped} exercises weren't in Steady's library and were left out.</T> : null}
      </Rise>
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line, marginTop: space.sm },
})
