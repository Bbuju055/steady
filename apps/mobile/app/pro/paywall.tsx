import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, ScrollView, StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from '../../components/Icon'
import { TopBar } from '../../components/TopBar'
import { Button, Chip, Press, Rise, T, tap } from '../../components/ui'
import { buy, FALLBACK_PRICES, loadPrices, PRIVACY_URL, PRO_KEY, restore, TERMS_URL, type PaywallPrices, type ProFeature, type PurchaseResult } from '../../lib/pro'
import { color, radius, space } from '../../lib/theme'

const BENEFITS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'upload', title: 'Import any plan, any time', body: 'From a PDF, a doc, a photo or Claude.' },
  { icon: 'spark', title: 'Your coach', body: 'The Today line, the weekly letter, and answers about your training.' },
  { icon: 'check', title: 'Everything else stays free', body: 'Logging, plans, the library, Claude, Health.' },
]

const EYEBROW: Record<ProFeature, string> = {
  import: 'More imports are part of Pro',
  coach: 'The coach is part of Pro',
  letter: 'The weekly letter is part of Pro',
}

/**
 * The paywall. One calm sheet: three lines, two prices, one button. It only ever opens from a Pro
 * feature the person reached for, never at launch or during a workout. Yearly is picked by default.
 */
export default function Paywall() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const { feature } = useLocalSearchParams<{ feature?: ProFeature }>()
  const prices = useQuery({ queryKey: ['paywall-prices'], queryFn: loadPrices, staleTime: 10 * 60_000 })
  const p: PaywallPrices = prices.data ?? { ...FALLBACK_PRICES, trialDays: null, savePercent: 0, packages: { yearly: null, monthly: null } }
  const [choice, setChoice] = useState<'yearly' | 'monthly'>('yearly')
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const trial = p.trialDays
  const price = choice === 'yearly' ? p.yearly : p.monthly
  const per = choice === 'yearly' ? 'year' : 'month'

  async function finish(run: () => Promise<PurchaseResult>, kind: 'buy' | 'restore') {
    setMessage(null)
    setBusy(kind)
    const res = await run()
    setBusy(null)
    if (res.ok) {
      tap('success')
      qc.setQueryData(PRO_KEY, res.status)
      void qc.invalidateQueries({ queryKey: PRO_KEY })
      router.back()
    } else if (!res.cancelled) {
      setMessage(res.message)
      void qc.invalidateQueries({ queryKey: PRO_KEY })
    }
  }

  return (
    <View style={styles.page}>
      <View style={{ paddingTop: space.md, paddingHorizontal: space.xl }}>
        <TopBar icon="close" />
      </View>

      {/* Scrolls only when the screen is too short (small phones, larger text, a message). */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.lg }]} showsVerticalScrollIndicator={false}>
      <View style={{ flexGrow: 1, justifyContent: 'center', paddingVertical: space.lg }}>
        <Rise i={0}>
          <T v="eyebrow" style={{ color: color.ember }}>{feature && EYEBROW[feature] ? EYEBROW[feature] : 'Steady Pro'}</T>
          <T v="title" style={{ marginTop: space.sm, fontSize: 30, lineHeight: 34 }}>Every plan in. A coach that reads your week.</T>
        </Rise>

        <Rise i={1} style={{ marginTop: space.xl, gap: space.lg }}>
          {BENEFITS.map((b) => (
            <View key={b.title} style={styles.benefit}>
              <View style={styles.benefitIcon}><Icon name={b.icon} size={17} tint={color.ember} /></View>
              <View style={{ flex: 1 }}>
                <T v="bodyStrong">{b.title}</T>
                <T v="small" style={{ marginTop: 1 }}>{b.body}</T>
              </View>
            </View>
          ))}
        </Rise>
      </View>

      <Rise i={2} style={{ gap: space.sm }}>
        <Option
          on={choice === 'yearly'}
          onPress={() => setChoice('yearly')}
          title="Yearly"
          sub={`${p.yearlyPerMonth} a month`}
          price={p.yearly}
          badge={p.savePercent >= 5 ? `Save ${p.savePercent}%` : undefined}
        />
        <Option on={choice === 'monthly'} onPress={() => setChoice('monthly')} title="Monthly" sub="Cancel anytime" price={p.monthly} />

        <Button
          label={trial ? `Start ${trial} days free` : 'Continue'}
          style={{ marginTop: space.md }}
          loading={busy === 'buy'}
          disabled={busy !== null}
          onPress={() => void finish(() => buy(p.packages[choice]), 'buy')}
        />
        <T v="small" style={{ textAlign: 'center', marginTop: space.xs }}>
          {trial
            ? `Then ${price} a ${per}. We'll remind you 2 days before the trial ends.`
            : `${price} a ${per}. Renews until you cancel.`}
        </T>
        <T v="small" style={styles.fine}>
          Renews automatically unless cancelled at least 24 hours before the period ends. Cancel anytime in Settings › Apple ID › Subscriptions.
        </T>

        {message ? (
          <Animated.View entering={FadeInDown} style={styles.message}>
            <Icon name="info" size={16} tint={color.amber} />
            <T v="small" style={{ flex: 1, color: color.chalk }}>{message}</T>
          </Animated.View>
        ) : null}

        <Animated.View entering={FadeIn.delay(300)} style={styles.links}>
          <Press haptic={null} onPress={() => void finish(restore, 'restore')} disabled={busy !== null} accessibilityRole="button" hitSlop={8}>
            <T v="small" style={styles.link}>{busy === 'restore' ? 'Restoring…' : 'Restore'}</T>
          </Press>
          <T v="small" style={{ color: color.faint }}>·</T>
          <Press haptic={null} onPress={() => void Linking.openURL(TERMS_URL)} accessibilityRole="link" hitSlop={8}>
            <T v="small" style={styles.link}>Terms</T>
          </Press>
          <T v="small" style={{ color: color.faint }}>·</T>
          <Press haptic={null} onPress={() => void Linking.openURL(PRIVACY_URL)} accessibilityRole="link" hitSlop={8}>
            <T v="small" style={styles.link}>Privacy</T>
          </Press>
        </Animated.View>
      </Rise>
      </ScrollView>
    </View>
  )
}

function Option({ on, onPress, title, sub, price, badge }: { on: boolean; onPress: () => void; title: string; sub: string; price: string; badge?: string }) {
  return (
    <Press onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${title}, ${price}`} style={[styles.option, on && styles.optionOn]}>
      <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
      <View style={{ flex: 1 }}>
        <T v="bodyStrong">{title}</T>
        <T v="small">{sub}</T>
      </View>
      {badge ? <Chip label={badge} tone="ember" /> : null}
      <T v="numberSmall" style={{ fontSize: 16 }}>{price}</T>
    </Press>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg },
  content: { flexGrow: 1, paddingHorizontal: space.xl },
  benefit: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  benefitIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: 1.5, borderColor: color.line },
  optionOn: { borderColor: color.ember, backgroundColor: color.raised },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: color.lineStrong, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: color.ember },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.ember },
  fine: { textAlign: 'center', fontSize: 11, lineHeight: 15, color: color.faint, marginTop: space.xs },
  message: { flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, borderRadius: radius.sm, backgroundColor: color.amberSoft },
  links: { flexDirection: 'row', justifyContent: 'center', gap: space.sm, marginTop: space.sm },
  link: { color: color.muted, textDecorationLine: 'underline' },
})
