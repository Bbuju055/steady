import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Icon } from '../components/Icon'
import { TopBar } from '../components/TopBar'
import { Button, ErrorState, Press, Screen, Spinner, T } from '../components/ui'
import { api } from '../lib/api'
import { keys, useToolContext } from '../lib/queries'
import { color, radius, space } from '../lib/theme'

/**
 * Every saved version of the plan, newest first. Restoring one saves it as a new version,
 * so nothing is ever lost, including the restore itself.
 */
export default function History() {
  const qc = useQueryClient()
  const plan = useToolContext().data?.activePlan
  const versions = useQuery({ queryKey: ['versions', plan?.id, plan?.currentVersion], queryFn: () => api.planVersions(plan!.id), enabled: !!plan })
  const [confirm, setConfirm] = useState<number | null>(null)
  const restore = useMutation({
    mutationFn: (n: number) => api.rollbackPlan(plan!.id, n),
    onSuccess: async () => {
      setConfirm(null)
      await qc.invalidateQueries({ queryKey: keys.context })
    },
  })

  if (!plan || versions.isLoading) return <Spinner />
  if (versions.error) return <Screen bar={<TopBar title="History" />}><ErrorState message={(versions.error as Error).message} onRetry={versions.refetch} /></Screen>

  const list = versions.data ?? []
  return (
    <Screen bar={<TopBar title="History" />} bottomInset={60}>
      <T v="title">Plan history</T>
      <T v="body" style={{ color: color.muted, marginTop: 4 }}>Every change you make is saved. Restore any version; the current one stays in this list too.</T>
      {restore.error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{(restore.error as Error).message}</T> : null}
      <View style={{ marginTop: space.xl, gap: space.sm }}>
        {list.map((v, i) => {
          const current = v.versionNumber === plan.currentVersion
          const asking = confirm === v.versionNumber
          return (
            <View key={v.id} style={[styles.row, current && styles.rowCurrent]}>
              <View style={styles.rail}>
                <View style={[styles.dot, current && { backgroundColor: color.ember }]} />
                {i < list.length - 1 ? <View style={styles.line} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: space.md }}>
                <T v="bodyStrong">{v.changeReason ?? `Version ${v.versionNumber}`}</T>
                <T v="small">{when(v.createdAt)} · version {v.versionNumber}{current ? ' · current' : ''}</T>
                {!current && !asking ? (
                  <Press onPress={() => setConfirm(v.versionNumber)} accessibilityLabel={`Restore version ${v.versionNumber}`} style={styles.restore}>
                    <Icon name="undo" size={14} tint={color.ember} />
                    <T v="bodyStrong" style={{ color: color.ember, fontSize: 14 }}>Restore this version</T>
                  </Press>
                ) : null}
                {asking ? (
                  <View style={{ marginTop: space.md, gap: space.sm }}>
                    <T v="small">Your plan goes back to how it was here. You can undo that from this list.</T>
                    <View style={{ flexDirection: 'row', gap: space.sm }}>
                      <Button label="Cancel" kind="secondary" onPress={() => setConfirm(null)} style={{ flex: 1, height: 48 }} />
                      <Button label="Restore" loading={restore.isPending} onPress={() => restore.mutate(v.versionNumber)} style={{ flex: 1, height: 48 }} />
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
          )
        })}
      </View>
    </Screen>
  )
}

function when(iso: string) {
  const d = new Date(iso)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md, paddingTop: space.sm, paddingHorizontal: space.md, borderRadius: radius.md },
  rowCurrent: { backgroundColor: color.surface },
  rail: { alignItems: 'center', width: 14, paddingTop: 6 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.lineStrong },
  line: { flex: 1, width: 2, backgroundColor: color.line, marginTop: 4 },
  restore: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: space.sm, paddingVertical: 4 },
})
