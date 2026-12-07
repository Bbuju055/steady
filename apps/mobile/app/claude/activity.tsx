import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Icon } from '../../components/Icon'
import { Group } from '../../components/SettingsList'
import { TopBar } from '../../components/TopBar'
import { ErrorState, Press, Screen, Spinner, T } from '../../components/ui'
import { api, type ClaudeActivity } from '../../lib/api'
import { color, radius, space } from '../../lib/theme'

/** Every change Claude saved directly, newest first, each with Undo while it still applies. */
export default function ClaudeActivityScreen() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['claude-activity'], queryFn: api.claudeActivity })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function undo(a: ClaudeActivity) {
    setBusy(a.id)
    setError(null)
    try {
      await api.undoClaudeActivity(a.id)
      await Promise.all(['claude-activity', 'claude-settings', 'claude-deleted', 'plans', 'plan', 'context'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const groups = groupByDay(list.data ?? [])

  return (
    <Screen bottomInset={60} bar={<TopBar title="Activity" />}>
      {list.isLoading ? <Spinner /> : list.error ? <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} /> : null}
      {list.data && !list.data.length ? (
        <T v="small" style={{ marginTop: space.xl, textAlign: 'center' }}>Nothing yet. When Claude can edit, each change it saves shows here, with Undo.</T>
      ) : null}
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error}</T> : null}
      {groups.map(([day, items]) => (
        <Group key={day} title={day}>
          {items.map((a, i) => (
            <View key={a.id} style={[styles.row, i < items.length - 1 && styles.line]}>
              <View style={[styles.icon, a.kind !== 'plan.edit' && { backgroundColor: color.emberSoft }]}>
                <Icon name={a.kind === 'plan.edit' ? 'edit' : 'trash'} size={14} tint={a.kind === 'plan.edit' ? color.muted : color.ember} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <T v="bodyStrong" style={{ fontSize: 14, lineHeight: 19 }}>{a.summary}</T>
                {a.lines.length > 1 ? a.lines.slice(0, 6).map((l) => <T key={l} v="small">· {l}</T>) : null}
                <T v="small" style={{ color: color.faint }}>{time(a.createdAt)} · {a.planName}</T>
              </View>
              {a.undone ? (
                <View style={[styles.btn, { backgroundColor: color.sageSoft }]}><T v="small" style={{ color: color.sage, fontSize: 12 }}>Undone</T></View>
              ) : a.canUndo ? (
                <Press onPress={() => void undo(a)} disabled={busy !== null} accessibilityLabel={`Undo: ${a.summary}`} style={styles.btn}>
                  <T v="small" style={{ color: color.chalk, fontSize: 12 }}>{busy === a.id ? '…' : a.kind === 'plan.delete' ? 'Restore' : 'Undo'}</T>
                </Press>
              ) : a.why ? (
                <T v="small" style={{ color: color.faint, fontSize: 11.5, maxWidth: 90, textAlign: 'right' }}>{a.why}</T>
              ) : null}
            </View>
          ))}
        </Group>
      ))}
      {list.data?.length ? (
        <T v="small" style={{ marginTop: space.lg, marginHorizontal: 4, color: color.faint }}>
          Undo puts the plan back to how it was before that change. It works while that change is still the plan's latest; after that, use the plan's version history.
        </T>
      ) : null}
    </Screen>
  )
}

function time(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function groupByDay(items: ClaudeActivity[]): [string, ClaudeActivity[]][] {
  const out = new Map<string, ClaudeActivity[]>()
  const today = new Date().toDateString()
  const y = new Date()
  y.setDate(y.getDate() - 1)
  const yesterday = y.toDateString()
  for (const a of items) {
    const d = new Date(a.createdAt)
    const key = d.toDateString() === today ? 'Today' : d.toDateString() === yesterday ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
    out.set(key, [...(out.get(key) ?? []), a])
  }
  return [...out.entries()]
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  icon: { width: 28, height: 28, borderRadius: 9, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  btn: { backgroundColor: color.raised, borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 5 },
})
