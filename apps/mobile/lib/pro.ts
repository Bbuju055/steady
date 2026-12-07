import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useCallback, useEffect } from 'react'
import { Linking, Platform } from 'react-native'
import Purchases, { PACKAGE_TYPE, PURCHASES_ERROR_CODE, type PurchasesPackage } from 'react-native-purchases'
import { api, ApiError, SITE_URL, type ProStatus } from './api'
import { DEMO } from './demo'

/**
 * Steady Pro: purchases through the App Store, via RevenueCat. The server is the source of truth
 * for what's unlocked (it re-reads RevenueCat itself), so after a purchase or restore the app asks
 * the server to refresh rather than trusting the phone.
 */

const IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? ''
/** Purchases work in this build: iOS, a RevenueCat key, and not the demo. */
export const PURCHASES_READY = Platform.OS === 'ios' && !!IOS_KEY && !DEMO

export const PRO_KEY = ['pro'] as const

const ENTITLEMENT = 'pro'

export const TERMS_URL = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/'
export const MANAGE_URL = 'https://apps.apple.com/account/subscriptions'
export const PRIVACY_URL = `${SITE_URL}/privacy`

/** What the paywall shows when the App Store prices can't be loaded. */
export const FALLBACK_PRICES = { yearly: '—', monthly: '—', yearlyPerMonth: '—' } as const

let configuredFor: string | null = null

let onCustomerInfo: (() => void) | null = null

/** Ties purchases to the Steady account (the Supabase auth id), so they follow the person. */
export async function identifyPurchaser(authId: string | null) {
  if (!PURCHASES_READY) return
  try {
    if (!configuredFor) {
      if (!authId) return
      Purchases.configure({ apiKey: IOS_KEY, appUserID: authId })
      configuredFor = authId
      Purchases.addCustomerInfoUpdateListener(() => onCustomerInfo?.())
    } else if (authId && authId !== configuredFor) {
      await Purchases.logIn(authId)
      configuredFor = authId
    } else if (!authId) {
      await Purchases.logOut().catch(() => undefined)
    }
  } catch {
    // Purchases stay unavailable for this launch; the paywall says so instead of crashing.
  }
}

export function usePro() {
  return useQuery<ProStatus>({ queryKey: PRO_KEY, queryFn: api.pro, staleTime: 60_000 })
}

/**
 * Pro, for gating UI: true while loading, and while there's no signal to ask, so nothing
 * flashes a paywall at a paying person. The last answer is kept on the phone for offline starts.
 */
export function useHasPro() {
  const q = usePro()
  if (q.data) return q.data.pro
  return !(q.isError && !(q.error instanceof ApiError && q.error.code === 'OFFLINE'))
}

export type ProFeature = 'import' | 'coach' | 'letter'

/** Opens a Pro screen, or the paywall first when the person doesn't have Pro. */
export function useOpenPro() {
  const router = useRouter()
  const hasPro = useHasPro()
  return useCallback(
    (href: string, feature: ProFeature) => {
      if (hasPro) router.push(href as never)
      else router.push({ pathname: '/pro/paywall', params: { feature } })
    },
    [hasPro, router],
  )
}

export interface PaywallPrices {
  yearly: string
  monthly: string
  yearlyPerMonth: string

  trialDays: number | null

  savePercent: number
  packages: { yearly: PurchasesPackage | null; monthly: PurchasesPackage | null }
}

function trialDaysOf(p: PurchasesPackage | null): number | null {
  const intro = p?.product.introPrice
  if (!intro || intro.price !== 0) return null
  const unit = intro.periodUnit
  const n = intro.periodNumberOfUnits * (intro.cycles || 1)
  return unit === 'DAY' ? n : unit === 'WEEK' ? n * 7 : unit === 'MONTH' ? n * 30 : null
}

export async function loadPrices(): Promise<PaywallPrices> {
  const fallback: PaywallPrices = { ...FALLBACK_PRICES, trialDays: null, savePercent: 0, packages: { yearly: null, monthly: null } }
  if (!PURCHASES_READY || !configuredFor) return fallback
  try {
    const offering = (await Purchases.getOfferings()).current
    const yearly = offering?.availablePackages.find((p) => p.packageType === PACKAGE_TYPE.ANNUAL) ?? null
    const monthly = offering?.availablePackages.find((p) => p.packageType === PACKAGE_TYPE.MONTHLY) ?? null
    if (!yearly || !monthly) return fallback
    return {
      yearly: yearly.product.priceString,
      monthly: monthly.product.priceString,
      yearlyPerMonth: yearly.product.pricePerMonthString ?? FALLBACK_PRICES.yearlyPerMonth,
      trialDays: trialDaysOf(yearly),
      savePercent: Math.max(0, Math.round((1 - yearly.product.price / (12 * monthly.product.price)) * 100)),
      packages: { yearly, monthly },
    }
  } catch {
    return fallback
  }
}

export type PurchaseResult = { ok: true; status: ProStatus } | { ok: false; cancelled: boolean; message: string }

const DAY_MS = 24 * 60 * 60 * 1000

/** One short line about where the person stands, for the You tab and the Pro screen. */
export function proHint(s: ProStatus): string {
  if (!s.pro) return 'Unlimited imports and your coach.'
  if (s.source === 'comp') return 'Pro, free for you'
  const days = s.expiresAt ? Math.max(0, Math.ceil((new Date(s.expiresAt).getTime() - Date.now()) / DAY_MS)) : null
  if (s.inTrial && days != null) return `Trial, ${days} day${days === 1 ? '' : 's'} left`
  if (!s.willRenew && s.expiresAt) return `Ends ${new Date(s.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
  return 'Active'
}

/** "Yearly" or "Monthly", from the App Store product id. */
export function planName(productId: string | null): string | null {
  if (!productId) return null
  return productId.endsWith('.yearly') ? 'Yearly' : productId.endsWith('.monthly') ? 'Monthly' : null
}

async function confirmWithServer(): Promise<ProStatus> {
  let last: ProStatus | null = null
  for (let i = 0; i < 4; i++) {
    try {
      last = await api.refreshPro()
      if (last.pro) return last
    } catch {
      // try again
    }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
  }
  return last ?? (await api.pro())
}

export async function buy(pkg: PurchasesPackage | null): Promise<PurchaseResult> {
  if (!PURCHASES_READY || !pkg) return { ok: false, cancelled: false, message: "Purchases aren't available in this version of Steady." }
  try {
    await Purchases.purchasePackage(pkg)
  } catch (e) {
    const err = e as { code?: string; userCancelled?: boolean; message?: string }
    if (err.userCancelled || err.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return { ok: false, cancelled: true, message: '' }
    if (err.code === PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) return { ok: false, cancelled: false, message: 'Your purchase is waiting for approval. Pro unlocks as soon as it goes through.' }
    return { ok: false, cancelled: false, message: err.message ?? 'The purchase didn’t go through.' }
  }
  const status = await confirmWithServer()
  if (status.inTrial && status.expiresAt) void scheduleTrialReminder(status.expiresAt)
  return status.pro ? { ok: true, status } : { ok: false, cancelled: false, message: 'Purchase made. Pro is still unlocking. Pull down on Today in a minute.' }
}

export async function restore(): Promise<PurchaseResult> {
  if (!PURCHASES_READY) return { ok: false, cancelled: false, message: "Purchases aren't available in this version of Steady." }
  let restoredPro: boolean
  try {
    const info = await Purchases.restorePurchases()
    restoredPro = info.entitlements.active[ENTITLEMENT] !== undefined
  } catch (e) {
    return { ok: false, cancelled: false, message: (e as Error).message ?? 'Could not restore purchases.' }
  }

  const status = restoredPro ? await confirmWithServer() : await api.refreshPro().catch(() => api.pro())
  return status.pro ? { ok: true, status } : { ok: false, cancelled: false, message: 'No Steady Pro purchase found for this Apple ID.' }
}

export async function manageSubscription() {
  if (PURCHASES_READY) {
    try {
      await Purchases.showManageSubscriptions()
      return
    } catch {
      // fall through to the App Store page
    }
  }
  await Linking.openURL(MANAGE_URL)
}

const TRIAL_REMINDER_ID = 'steady.trial-reminder'
const TWO_DAYS = 2 * 24 * 60 * 60 * 1000

/** The promise on the paywall: a reminder 2 days before the trial turns into a charge. */
export async function scheduleTrialReminder(expiresAt: string) {
  try {
    const when = new Date(new Date(expiresAt).getTime() - TWO_DAYS)
    if (when.getTime() < Date.now() + 60_000) return
    let { granted } = await Notifications.getPermissionsAsync()
    if (!granted) ({ granted } = await Notifications.requestPermissionsAsync())
    if (!granted) return
    await Notifications.cancelScheduledNotificationAsync(TRIAL_REMINDER_ID).catch(() => undefined)
    await Notifications.scheduleNotificationAsync({
      identifier: TRIAL_REMINDER_ID,
      content: {
        title: 'Your free week ends in 2 days',
        body: 'Steady Pro starts then. Keep it, or cancel any time in Settings before it ends.',
        data: { url: '/pro' },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when },
    })
  } catch {
    // A missing reminder must never break a purchase.
  }
}

/** Keeps the Pro query fresh after the app hears of a change (a purchase made elsewhere, a renewal). */
export function useProListener() {
  const qc = useQueryClient()
  useEffect(() => {
    onCustomerInfo = () => void qc.invalidateQueries({ queryKey: PRO_KEY })
    return () => {
      onCustomerInfo = null
    }
  }, [qc])
}
