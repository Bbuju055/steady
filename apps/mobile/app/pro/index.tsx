import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'
import { Icon } from '../../components/Icon'
import { TopBar } from '../../components/TopBar'
import { Button, Chip, ErrorState, Press, Rise, Screen, Spinner, T, tap } from '../../components/ui'
import type { ProStatus } from '../../lib/api'
import { loadPrices, manageSubscription, planName, PRO_KEY, proHint, restore, usePro } from '../../lib/pro'
import { color, radius, space } from '../../lib/theme'

/** You › Steady Pro: what you have, when it charges, and the two Apple buttons. */
export default function ProScreen() {
  const router = useRouter()
  const qc = useQueryClient()
  const pro = usePro()
  const prices = useQuery({ queryKey: ['paywall-prices'], queryFn: loadPrices, staleTime: 10 * 60_000 })
  const [restoring, setRestoring] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  if (pro.isLoading) {
    return (
      <Screen bar={<TopBar title="Steady Pro" />}>
        <View style={{ height: 240, justifyContent: 'center' }}><Spinner /></View>
      </Screen>
    )
  }
  if (pro.error || !pro.data) {
    return (
      <Screen bar={<TopBar title="Steady Pro" />}>
        <ErrorState message={(pro.error as Error)?.message ?? 'Could not load Steady Pro.'} onRetry={() => void pro.refetch()} />
      </Screen>
    )
  }
  const s = pro.data

  async function doRestore() {
    setMessage(null)
    setRestoring(true)
    const res = await restore()
    setRestoring(false)
    if (res.ok) {
      tap('success')
      qc.setQueryData(PRO_KEY, res.status)
      setMessage('Steady Pro is restored on this account.')
    } else if (!res.cancelled) setMessage(res.message)
  }

  const plan = planName(s.productId)
  const planPrice = plan === 'Yearly' ? prices.data?.yearly : plan === 'Monthly' ? prices.data?.monthly : null

  return (
    <Screen bar={<TopBar title="" />}>
      <Rise i={0}>
        <T v="eyebrow">You</T>
        <T v="title" style={{ marginTop: space.sm }}>Steady Pro</T>
        <View style={{ flexDirection: 'row', marginTop: space.sm }}>
          <Chip label={headline(s)} tone={!s.pro ? 'neutral' : !s.willRenew && s.source === 'revenuecat' ? 'amber' : 'sage'} />
        </View>
      </Rise>

      {s.pro ? (
        <Rise i={1} style={styles.group}>
          {s.source === 'comp' ? (
            <Line label="Plan" value="Free, on the house" />
          ) : (
            <>
              {plan ? <Line label="Plan" value={planPrice ? `${plan}, ${planPrice}` : plan} /> : null}
              {s.expiresAt ? <Line label={dateLabel(s)} value={shortDate(s.expiresAt)} /> : null}
            </>
          )}
          <Line label="Imports this month" value={String(s.importsThisMonth)} last />
        </Rise>
      ) : (
        <Rise i={1} style={{ marginTop: space.xl, gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>
            Pro adds unlimited plan imports and your coach: the Today line, the weekly letter, and answers about your training. Everything else in Steady stays free.
          </T>
          <Button label="See Steady Pro" style={{ marginTop: space.sm }} onPress={() => router.push('/pro/paywall')} />
        </Rise>
      )}

      <Rise i={2} style={styles.group}>
        {s.source === 'revenuecat' ? <Action label="Manage subscription" onPress={() => void manageSubscription()} /> : null}
        <Action label={restoring ? 'Restoring…' : 'Restore purchases'} onPress={() => void doRestore()} last />
      </Rise>

      {message ? (
        <Animated.View entering={FadeInDown} style={styles.message}>
          <Icon name="info" size={16} tint={color.muted} />
          <T v="small" style={{ flex: 1, color: color.chalk }}>{message}</T>
        </Animated.View>
      ) : null}

      <Rise i={3}>
        <T v="small" style={{ marginTop: space.xl }}>
          {s.source === 'comp'
            ? 'Your account has Pro for free. There is nothing to manage or cancel.'
            : 'Cancel in the App Store anytime. If you do, your plans and history stay. Only imports and the coach pause.'}
        </T>
      </Rise>
    </Screen>
  )
}

function headline(s: ProStatus): string {
  return s.pro ? proHint(s) : 'Free'
}

function dateLabel(s: ProStatus) {
  if (!s.willRenew) return 'Ends'
  return s.inTrial ? 'First charge' : 'Renews'
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function Line({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowLine]}>
      <T v="body" style={{ flex: 1, color: color.muted }}>{label}</T>
      <T v="bodyStrong">{value}</T>
    </View>
  )
}

function Action({ label, onPress, last }: { label: string; onPress: () => void; last?: boolean }): ReactNode {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.row, !last && styles.rowLine]}>
      <T v="bodyStrong" style={{ flex: 1 }}>{label}</T>
      <Icon name="chevron" size={16} tint={color.faint} />
    </Press>
  )
}

const styles = StyleSheet.create({
  group: { marginTop: space.xl, borderRadius: radius.md, backgroundColor: color.surface, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 54, paddingHorizontal: space.lg },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  message: { flexDirection: 'row', gap: space.sm, alignItems: 'center', marginTop: space.md, padding: space.md, borderRadius: radius.sm, backgroundColor: color.surface },
})
