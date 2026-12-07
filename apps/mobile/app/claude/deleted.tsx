import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Group } from '../../components/SettingsList'
import { TopBar } from '../../components/TopBar'
import { ErrorState, Press, Screen, Spinner, T } from '../../components/ui'
import { api, type ClaudeDeletedItem } from '../../lib/api'
import { color, radius, space } from '../../lib/theme'

/** Plans and exercises Claude removed in the last 30 days, each restorable. */
export default function ClaudeDeletedScreen() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['claude-deleted'], queryFn: api.claudeDeleted })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [restored, setRestored] = useState<string | null>(null)

  async function restore(item: ClaudeDeletedItem) {
    if (!item.activityId) return
    setBusy(item.activityId)
    setError(null)
    try {
      await api.undoClaudeActivity(item.activityId)
      setRestored(item.kind === 'plan' ? `${item.title} is back in your plans, with its history.` : 'Put back in the plan.')
      await Promise.all(['claude-deleted', 'claude-activity', 'claude-settings', 'plans', 'plan', 'context'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const items = list.data ?? []

  return (
    <Screen bottomInset={60} bar={<TopBar title="Recently deleted" />}>
      {list.isLoading ? <Spinner /> : list.error ? <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} /> : null}
      {restored ? <T v="small" style={{ color: color.sage, marginTop: space.md }}>{restored}</T> : null}
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error}</T> : null}
      {list.data ? (
        <Group note="Plans with workouts keep their history after 30 days, hidden. Plans without workouts are removed for good.">
          {items.length ? (
            items.map((item, i) => (
              <View key={`${item.kind}:${item.activityId ?? item.title}`} style={[styles.row, i < items.length - 1 && styles.line]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="bodyStrong" style={{ fontSize: 14 }}>{item.title}</T>
                  <T v="small">{item.detail}</T>
                  <T v="small" style={{ color: color.faint }}>Deleted by Claude · {item.daysLeft} day{item.daysLeft === 1 ? '' : 's'} left</T>
                </View>
                {item.canRestore && item.activityId ? (
                  <Press onPress={() => void restore(item)} disabled={busy !== null} accessibilityLabel={`Restore ${item.title}`} style={styles.btn}>
                    <T v="small" style={{ color: color.chalk, fontSize: 12 }}>{busy === item.activityId ? '…' : 'Restore'}</T>
                  </Press>
                ) : item.why ? (
                  <T v="small" style={{ color: color.faint, fontSize: 11.5, maxWidth: 90, textAlign: 'right' }}>{item.why}</T>
                ) : null}
              </View>
            ))
          ) : (
            <View style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <T v="bodyStrong" style={{ fontSize: 14 }}>Nothing here</T>
                <T v="small">Plans and exercises Claude deletes wait here for 30 days.</T>
              </View>
            </View>
          )}
        </Group>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  btn: { backgroundColor: color.raised, borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 5 },
})
