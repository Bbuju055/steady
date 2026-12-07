import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Icon } from '../../components/Icon'
import { Choice, Group, Row } from '../../components/SettingsList'
import { Sheet } from '../../components/edit'
import { TopBar } from '../../components/TopBar'
import { Button, ErrorState, Press, Screen, Spinner, T } from '../../components/ui'
import { api, type ClaudeAccess, type ClaudeSettings } from '../../lib/api'
import { useConnector } from '../../lib/queries'
import { color, radius, space } from '../../lib/theme'

const LABEL: Record<ClaudeAccess, string> = { read: 'Read only', suggest: 'Suggest only', edit: 'Can edit' }

/**
 * You, Connected apps, Claude: what Claude may do (for everything, or per plan with the
 * one Edit button), what it changed (Activity, with Undo) and what it removed (Recently
 * deleted, 30 days). Suggest only stays the default.
 */
export default function ClaudeSettingsScreen() {
  const router = useRouter()
  const qc = useQueryClient()
  const settings = useQuery({ queryKey: ['claude-settings'], queryFn: api.claudeSettings })
  const connector = useConnector()
  const link = connector.data?.links.find((l) => l.client === 'claude' && l.connected) ?? null
  const [editing, setEditing] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  const patch = (fn: (s: ClaudeSettings) => ClaudeSettings) => qc.setQueryData<ClaudeSettings>(['claude-settings'], (s) => (s ? fn(s) : s))
  const setAccess = useMutation({
    mutationFn: api.setClaudeAccess,
    onMutate: (access) => patch((s) => ({ ...s, access })),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['claude-settings'] }),
  })
  const setPlan = useMutation({
    mutationFn: ({ planId, access }: { planId: string; access: ClaudeAccess | null }) => api.setPlanClaudeAccess(planId, access),
    onMutate: ({ planId, access }) => patch((s) => ({ ...s, plans: s.plans.map((p) => (p.id === planId ? { ...p, access } : p)) })),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['claude-settings'] }),
  })
  const disconnect = useMutation({
    mutationFn: api.disconnectClaude,
    onSuccess: () => {
      setConfirmDisconnect(false)
      void qc.invalidateQueries({ queryKey: ['connector'] })
      router.back()
    },
  })

  const s = settings.data
  const error = (setAccess.error ?? setPlan.error) as Error | null

  return (
    <Screen
      bottomInset={60}
      bar={
        <TopBar
          title="Claude"
          right={
            s?.plans.length ? (
              <Press onPress={() => setEditing((e) => !e)} accessibilityLabel={editing ? 'Done' : 'Edit'} style={styles.edit}>
                <T v="bodyStrong" style={{ fontSize: 14 }}>{editing ? 'Done' : 'Edit'}</T>
              </Press>
            ) : null
          }
        />
      }
    >
      <View style={styles.app}>
        <View style={styles.logo}><Icon name="spark" size={20} tint="#fff" /></View>
        <View style={{ flex: 1 }}>
          <T v="heading">Claude</T>
          <T v="small" style={{ color: link ? color.sage : color.muted }}>
            {link ? `Connected${link.lastUsedAt ? ` · last used ${new Date(link.lastUsedAt).toLocaleDateString()}` : ''}` : 'Not connected'}
          </T>
        </View>
      </View>

      {settings.isLoading ? <Spinner /> : settings.error ? <ErrorState message={(settings.error as Error).message} onRetry={() => settings.refetch()} /> : null}

      {s ? (
        <>
          <Group title="What Claude can do">
            <Choice label="Read only" hint="Sees your plans and workout history. Changes nothing." selected={s.access === 'read'} onPress={() => setAccess.mutate('read')} last={false} />
            <Choice label="Suggest only" tag="Default" hint="Proposes changes. You approve each one in Steady." selected={s.access === 'suggest'} onPress={() => setAccess.mutate('suggest')} last={false} />
            <Choice label="Can edit" hint="Saves changes right away. Asks in the chat before any delete. Undo anything in Activity." selected={s.access === 'edit'} onPress={() => setAccess.mutate('edit')} last />
          </Group>

          {s.plans.length ? (
            <Group title="Per plan" note={editing ? 'A plan’s own setting wins over the default.' : 'Tap Edit to give one plan its own setting.'}>
              {s.plans.map((p, i) => {
                const shown = p.access ?? s.access
                const last = i === s.plans.length - 1
                if (editing) {
                  return (
                    <View key={p.id} style={[styles.editRow, !last && styles.rowLine]}>
                      <T v="bodyStrong" numberOfLines={1}>{p.name}</T>
                      <View style={styles.seg}>
                        {([null, 'read', 'suggest', 'edit'] as const).map((v) => (
                          <Press
                            key={String(v)}
                            onPress={() => setPlan.mutate({ planId: p.id, access: v })}
                            accessibilityLabel={`${p.name}: ${v ? LABEL[v] : 'Follow default'}`}
                            accessibilityState={{ selected: p.access === v }}
                            style={[styles.segBtn, p.access === v && { backgroundColor: color.lineStrong }]}
                          >
                            <T v="small" style={{ fontSize: 12.5, color: p.access === v ? color.chalk : color.muted }}>{v === null ? 'Default' : v === 'read' ? 'Read' : v === 'suggest' ? 'Suggest' : 'Edit'}</T>
                          </Press>
                        ))}
                      </View>
                    </View>
                  )
                }
                return (
                  <Row key={p.id} label={p.name} hint={`${p.isActive ? 'Active plan' : 'Not active'}${p.access ? '' : ' · follows default'}`} last={last}>
                    <View style={[styles.pill, shown === 'edit' && { backgroundColor: color.amberSoft }]}>
                      <T v="small" style={{ fontSize: 11.5, color: shown === 'edit' ? color.amber : shown === 'read' ? color.faint : color.muted }}>{LABEL[shown]}</T>
                    </View>
                  </Row>
                )
              })}
            </Group>
          ) : null}

          <Group>
            <Row label="Activity" hint="What Claude changed, with undo" last={false} onPress={() => router.push('/claude/activity')}>
              {s.activityCount ? <T v="small">{s.activityCount}</T> : null}
            </Row>
            <Row label="Recently deleted" hint="Kept 30 days" last onPress={() => router.push('/claude/deleted')}>
              {s.deletedCount ? <T v="small">{s.deletedCount}</T> : null}
            </Row>
          </Group>

          <T v="small" style={{ marginTop: space.lg, marginHorizontal: 4, color: color.faint }}>
            Claude can never delete your workout history or your account. It can't see your check-ins, body weight, photos or Apple Health data.
          </T>
          {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error.message}</T> : null}
        </>
      ) : null}

      {link ? (
        <Group>
          <Row label="Disconnect Claude" danger last onPress={() => setConfirmDisconnect(true)} />
        </Group>
      ) : null}

      <Sheet open={confirmDisconnect} onClose={() => setConfirmDisconnect(false)} title="Disconnect Claude?">
        <View style={{ gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>Disconnecting blocks Claude straight away and withdraws anything it sent that you haven't approved. To use it again, sign in to Steady from Claude.</T>
          <Button label="Disconnect" loading={disconnect.isPending} onPress={() => disconnect.mutate()} />
          <Button label="Cancel" kind="secondary" onPress={() => setConfirmDisconnect(false)} />
          {disconnect.error ? <T v="small" style={{ color: color.danger }}>{(disconnect.error as Error).message}</T> : null}
        </View>
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  edit: { height: 36, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, alignItems: 'center', justifyContent: 'center' },
  app: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, marginTop: space.md },
  logo: { width: 40, height: 40, borderRadius: 11, backgroundColor: '#D97757', alignItems: 'center', justifyContent: 'center' },
  editRow: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  seg: { flexDirection: 'row', backgroundColor: color.raised, borderRadius: 10, padding: 2 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 8 },
  pill: { backgroundColor: color.raised, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3 },
})
