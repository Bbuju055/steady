import { useRouter } from 'expo-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { AppState, StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { api, type ClaudeNewPlan, type ClaudePlanChange } from '../lib/api'
import { useConnector, useConnectorDecision } from '../lib/queries'
import { color, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { Button, Card, Rise, T, tap } from './ui'

/**
 * "From Claude": plan changes and new plans Claude sent through the connector, waiting
 * for the person's decision. Nothing Claude sends changes a plan until it's approved here.
 * Renders nothing when there's nothing waiting.
 */
export function FromClaude({ i = 1, planId }: { i?: number; planId?: string }) {
  const { data, refetch } = useConnector()

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch()
    })
    return () => sub.remove()
  }, [refetch])

  const changes = (data?.inbox.planChanges ?? []).filter((c) => !planId || c.planId === planId)
  const plans = planId ? [] : (data?.inbox.newPlans ?? [])
  if (changes.length === 0 && plans.length === 0) return null

  return (
    <Rise i={i} style={{ marginTop: space.xl, gap: space.md }}>
      <View style={styles.header}>
        <Icon name="spark" size={14} tint={color.ember} />
        <T v="eyebrow" style={{ color: color.ember }}>From Claude</T>
      </View>
      {plans.map((p) => <NewPlanCard key={p.importId} plan={p} />)}
      {changes.map((c) => <ChangeCard key={c.id} change={c} />)}
    </Rise>
  )
}

function ChangeCard({ change }: { change: ClaudePlanChange }) {
  const decide = useConnectorDecision()
  const busy = decide.isPending
  const run = (approve: boolean) => {
    tap(approve ? 'success' : 'light')
    decide.mutate({ planId: change.planId, proposalId: change.id, approve })
  }

  return (
    <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(180)} layout={LinearTransition}>
      <Card style={styles.card}>
        <T v="small" style={{ color: color.muted }}>{change.planName}</T>
        <T v="heading" style={{ marginTop: 2 }}>{change.lines.length === 1 ? change.lines[0] : `${change.lines.length} changes`}</T>
        <T v="body" style={{ color: color.muted, marginTop: space.sm }}>{change.reason}</T>
        {change.lines.length > 1 ? (
          <View style={styles.lines}>
            {change.lines.map((line, n) => (
              <View key={n} style={styles.line}>
                <View style={styles.dot} />
                <T v="body" style={{ flex: 1 }}>{line}</T>
              </View>
            ))}
          </View>
        ) : null}
        {change.outdated ? (
          <>
            <T v="small" style={{ color: color.amber, marginTop: space.md }}>Your plan changed since Claude suggested this, so it can't be applied. Ask Claude again if you still want it.</T>
            <Button label="Dismiss" kind="secondary" loading={busy} style={{ marginTop: space.md }} onPress={() => run(false)} />
          </>
        ) : (
          <View style={styles.actions}>
            <Button label="Not now" kind="secondary" disabled={busy} style={{ flex: 1 }} onPress={() => run(false)} />
            <Button label="Approve" loading={busy && decide.variables?.approve} disabled={busy} style={{ flex: 1 }} onPress={() => run(true)} />
          </View>
        )}
        {decide.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(decide.error as Error).message}</T> : null}
      </Card>
    </Animated.View>
  )
}

function NewPlanCard({ plan }: { plan: ClaudeNewPlan }) {
  const router = useRouter()
  const qc = useQueryClient()
  const [dismissed, setDismissed] = useState(false)
  const dismiss = useMutation({ mutationFn: () => api.dismissImport(plan.importId), onSuccess: () => { tap('light'); setDismissed(true) } })
  const restore = useMutation({ mutationFn: () => api.restoreImport(plan.importId), onSuccess: () => setDismissed(false) })

  useEffect(() => {
    if (!dismissed) return
    const t = setTimeout(() => void qc.invalidateQueries({ queryKey: ['connector'] }), 4000)
    return () => clearTimeout(t)
  }, [dismissed, qc])
  if (dismissed) {
    return (
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(180)} layout={LinearTransition}>
        <Card style={[styles.card, styles.undo]}>
          <T v="body" style={{ flex: 1, color: color.muted }}>Dismissed {plan.name}.</T>
          <Button label="Undo" kind="secondary" loading={restore.isPending} onPress={() => restore.mutate()} />
        </Card>
      </Animated.View>
    )
  }
  const s = plan.summary
  const toCheck = s ? s.needsConfirmation + s.unmatched : 0
  return (
    <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(180)} layout={LinearTransition}>
      <Card style={styles.card}>
        <T v="small" style={{ color: color.muted }}>New plan</T>
        <T v="heading" style={{ marginTop: 2 }}>{plan.name}</T>
        {s ? (
          <T v="body" style={{ color: color.muted, marginTop: space.sm }}>
            {s.sessions} sessions · {s.exercises} exercises{toCheck ? ` · ${toCheck} to check` : ''}
          </T>
        ) : null}
        <View style={styles.actions}>
          <Button label="Dismiss" kind="secondary" loading={dismiss.isPending} style={{ flex: 1 }} onPress={() => dismiss.mutate()} />
          <Button label="Review plan" disabled={dismiss.isPending} style={{ flex: 2 }} onPress={() => router.push(`/import/${plan.importId}`)} />
        </View>
        {dismiss.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(dismiss.error as Error).message}</T> : null}
      </Card>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 2 },
  card: { borderWidth: 1, borderColor: color.emberSoft },
  lines: { marginTop: space.md, gap: space.sm, padding: space.md, borderRadius: radius.sm, backgroundColor: color.raised },
  line: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: color.ember, marginTop: 9 },
  actions: { flexDirection: 'row', gap: space.md, marginTop: space.lg },
  undo: { flexDirection: 'row', alignItems: 'center', gap: space.md },
})
