import type { Prisma } from '@prisma/client'
import { prisma } from '../db/client'

type Db = Prisma.TransactionClient | typeof prisma
import { ServiceError } from './tool-core'

/**
 * Steady Pro. Purchases happen in the App Store through RevenueCat, which is the source of truth.
 * The server keeps a copy on the User row (proSource, proExpiresAt, ...) so it can gate the
 * features that cost AI money: plan imports after the first, and the coach.
 *
 * The copy is refreshed from RevenueCat's REST API, never from a request body: on RevenueCat's
 * webhook, and when the app asks right after a purchase or restore. A "comp" grant is a free Pro
 * set by hand (for example a team member's account) and a refresh never overwrites it.
 */

export const PRO_ENTITLEMENT = 'pro'

const GRACE_MS = 10 * 60 * 1000

export interface ProFields {
  proSource: string | null
  proExpiresAt: Date | null
  proProductId: string | null
  proInTrial: boolean
  proWillRenew: boolean
}

export function isPro(user: ProFields, now = new Date()): boolean {
  if (user.proSource === 'comp') return true
  if (user.proSource === 'revenuecat' && user.proExpiresAt) return user.proExpiresAt.getTime() + GRACE_MS > now.getTime()
  return false
}

export interface ProView {
  pro: boolean
  source: 'comp' | 'revenuecat' | null
  expiresAt: string | null
  productId: string | null
  inTrial: boolean
  willRenew: boolean
  /** The free first import is still available (only meaningful without Pro). */
  freeImportAvailable: boolean

  importsThisMonth: number
}

const proSelect = {
  id: true,
  proSource: true,
  proExpiresAt: true,
  proProductId: true,
  proInTrial: true,
  proWillRenew: true,
} as const

export function toProView(user: ProFields, freeImportAvailable: boolean, importsThisMonth = 0): ProView {
  const pro = isPro(user)
  return {
    pro,
    source: pro ? (user.proSource as 'comp' | 'revenuecat') : null,
    expiresAt: pro && user.proExpiresAt ? user.proExpiresAt.toISOString() : null,
    productId: pro ? user.proProductId : null,
    inTrial: pro && user.proInTrial,
    willRenew: pro && user.proWillRenew,
    freeImportAvailable,
    importsThisMonth,
  }
}

interface RcEntitlement {
  expires_date: string | null
  product_identifier: string
}
interface RcSubscription {
  period_type?: string
  unsubscribe_detected_at?: string | null
  billing_issues_detected_at?: string | null
  expires_date?: string | null
}
interface RcSubscriber {
  subscriber: {
    entitlements: Record<string, RcEntitlement>
    subscriptions: Record<string, RcSubscription>
  }
}

/** What the server stores, read from RevenueCat's subscriber record. Pure, for tests. */
export function proFromSubscriber(body: RcSubscriber): Omit<ProFields, 'proSource'> & { active: boolean } {
  const ent = body.subscriber?.entitlements?.[PRO_ENTITLEMENT]
  if (!ent) return { active: false, proExpiresAt: null, proProductId: null, proInTrial: false, proWillRenew: false }

  const expires = ent.expires_date ? new Date(ent.expires_date) : new Date('2999-01-01T00:00:00Z')
  const sub = body.subscriber.subscriptions?.[ent.product_identifier]
  return {
    active: true,
    proExpiresAt: expires,
    proProductId: ent.product_identifier,
    proInTrial: sub?.period_type === 'trial',
    proWillRenew: !!sub && !sub.unsubscribe_detected_at && !sub.billing_issues_detected_at,
  }
}

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

async function fetchSubscriber(appUserId: string, fetcher: FetchLike): Promise<RcSubscriber> {
  const key = process.env.REVENUECAT_SECRET_KEY
  if (!key) throw new ServiceError('UNAVAILABLE', 'Purchases are not set up on the server yet.', 503, { reason: 'not_configured' }, true)
  const res = await fetcher(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
    headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
  })
  if (!res.ok) throw new ServiceError('UNAVAILABLE', 'Could not check your subscription right now. Try again in a moment.', 503, { status: res.status }, true)
  return (await res.json()) as RcSubscriber
}

/**
 * Reads the person's Pro status from RevenueCat and saves it. The RevenueCat app user id is the
 * Supabase auth id (the app logs in to RevenueCat with it). A comp grant is left as it is.
 */
export async function refreshPro(authId: string, fetcher: FetchLike = fetch as unknown as FetchLike) {
  const user = await prisma.user.findUnique({ where: { authId }, select: proSelect })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  if (user.proSource === 'comp') return user
  const read = proFromSubscriber(await fetchSubscriber(authId, fetcher))
  return prisma.user.update({
    where: { id: user.id },
    data: read.active
      ? { proSource: 'revenuecat', proExpiresAt: read.proExpiresAt, proProductId: read.proProductId, proInTrial: read.proInTrial, proWillRenew: read.proWillRenew, proCheckedAt: new Date() }
      : { proSource: null, proExpiresAt: null, proProductId: null, proInTrial: false, proWillRenew: false, proCheckedAt: new Date() },
    select: proSelect,
  })
}

/** Parsers that cost no AI call on our side, so they never use up the free import. */
export const FREE_PARSERS = ['sample:v1', 'claude-connector:v1']

function countAiImports(userId: string, since?: Date, db: Db = prisma) {
  return db.importJob.count({
    where: {
      userId,
      status: { not: 'FAILED' },
      OR: [{ parser: null }, { parser: { notIn: FREE_PARSERS } }],
      ...(since ? { createdAt: { gte: since } } : {}),
    },
  })
}

/** True once the person has had an AI-read import that didn't fail. */
export async function usedFreeImport(userId: string, db: Db = prisma): Promise<boolean> {
  return (await countAiImports(userId, undefined, db)) > 0
}

export async function proViewFor(authId: string, now = new Date()): Promise<ProView> {
  const user = await prisma.user.findUnique({ where: { authId }, select: proSelect })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const [ever, thisMonth] = await Promise.all([countAiImports(user.id), countAiImports(user.id, monthStart)])
  return toProView(user, ever === 0, thisMonth)
}

/**
 * Throws PRO_REQUIRED (402) when an AI import needs Pro: no Pro and the free one is used.
 * Pass the transaction that holds the person's row lock, so the check and the new import
 * can't be split by a parallel request.
 */
export async function assertCanImport(userId: string, db: Db = prisma) {
  const user = await db.user.findUnique({ where: { id: userId }, select: proSelect })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  if (isPro(user)) return
  if (await usedFreeImport(userId, db)) {
    throw new ServiceError('PRO_REQUIRED', 'Your first import was on us. More imports are part of Steady Pro.', 402, { feature: 'import' })
  }
}
