import { describe, test, expect, vi, beforeEach } from 'vitest'

const { prisma } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    importJob: { count: vi.fn() },
  },
}))
vi.mock('../db/client', () => ({ prisma }))

import { assertCanImport, isPro, proFromSubscriber, proViewFor, refreshPro, toProView, type FetchLike } from './billing'
import { webhookUserIds, billingRoutes } from '../routes/billing'

const none = { proSource: null, proExpiresAt: null, proProductId: null, proInTrial: false, proWillRenew: false }
const AUTH = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.REVENUECAT_WEBHOOK_AUTH
  process.env.REVENUECAT_SECRET_KEY = 'sk_test'
})

describe('isPro', () => {
  const now = new Date('2026-12-01T12:00:00Z')
  test('comp is Pro with no expiry', () => {
    expect(isPro({ ...none, proSource: 'comp' }, now)).toBe(true)
  })
  test('a RevenueCat subscription is Pro until it expires, plus a short grace', () => {
    expect(isPro({ ...none, proSource: 'revenuecat', proExpiresAt: new Date('2026-12-08T12:00:00Z') }, now)).toBe(true)
    expect(isPro({ ...none, proSource: 'revenuecat', proExpiresAt: new Date('2026-12-01T11:55:00Z') }, now)).toBe(true)
    expect(isPro({ ...none, proSource: 'revenuecat', proExpiresAt: new Date('2026-12-01T11:00:00Z') }, now)).toBe(false)
  })
  test('nothing stored is not Pro', () => {
    expect(isPro(none, now)).toBe(false)
  })
})

describe('proFromSubscriber', () => {
  test('reads the pro entitlement, the trial and auto-renew', () => {
    const read = proFromSubscriber({
      subscriber: {
        entitlements: { pro: { expires_date: '2026-12-08T12:00:00Z', product_identifier: 'com.example.steady.pro.yearly' } },
        subscriptions: { 'com.example.steady.pro.yearly': { period_type: 'trial', unsubscribe_detected_at: null, billing_issues_detected_at: null } },
      },
    })
    expect(read).toEqual({
      active: true,
      proExpiresAt: new Date('2026-12-08T12:00:00Z'),
      proProductId: 'com.example.steady.pro.yearly',
      proInTrial: true,
      proWillRenew: true,
    })
  })
  test('a cancelled subscription stays Pro but will not renew', () => {
    const read = proFromSubscriber({
      subscriber: {
        entitlements: { pro: { expires_date: '2026-12-08T12:00:00Z', product_identifier: 'm' } },
        subscriptions: { m: { period_type: 'normal', unsubscribe_detected_at: '2026-12-02T00:00:00Z' } },
      },
    })
    expect(read.active).toBe(true)
    expect(read.proWillRenew).toBe(false)
    expect(read.proInTrial).toBe(false)
  })
  test('no entitlement is not Pro', () => {
    expect(proFromSubscriber({ subscriber: { entitlements: {}, subscriptions: {} } }).active).toBe(false)
  })
})

describe('refreshPro', () => {
  const fetchOk = (body: unknown): FetchLike => vi.fn(async () => ({ ok: true, status: 200, json: async () => body }))

  test('saves what RevenueCat says, asking with the secret key and the auth id', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none })
    prisma.user.update.mockResolvedValue({})
    const fetcher = fetchOk({
      subscriber: { entitlements: { pro: { expires_date: '2027-12-01T00:00:00Z', product_identifier: 'y' } }, subscriptions: { y: { period_type: 'normal' } } },
    })
    await refreshPro(AUTH, fetcher)
    expect(fetcher).toHaveBeenCalledWith(`https://api.revenuecat.com/v1/subscribers/${AUTH}`, expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer sk_test' }) }))
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ proSource: 'revenuecat', proExpiresAt: new Date('2027-12-01T00:00:00Z'), proProductId: 'y', proWillRenew: true })
  })

  test('clears Pro when RevenueCat has no entitlement', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none, proSource: 'revenuecat', proExpiresAt: new Date() })
    prisma.user.update.mockResolvedValue({})
    await refreshPro(AUTH, fetchOk({ subscriber: { entitlements: {}, subscriptions: {} } }))
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ proSource: null, proExpiresAt: null })
  })

  test('never touches a comp grant', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none, proSource: 'comp' })
    const fetcher = fetchOk({})
    await refreshPro(AUTH, fetcher)
    expect(fetcher).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  test('fails as unavailable when RevenueCat is unreachable or not configured', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none })
    await expect(refreshPro(AUTH, vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })))).rejects.toMatchObject({ status: 503 })
    delete process.env.REVENUECAT_SECRET_KEY
    await expect(refreshPro(AUTH, fetchOk({}))).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' })
  })
})

describe('assertCanImport', () => {
  test('the first AI import is free', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none })
    prisma.importJob.count.mockResolvedValue(0)
    await expect(assertCanImport('u1')).resolves.toBeUndefined()
  })
  test('after that, imports need Pro (402)', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none })
    prisma.importJob.count.mockResolvedValue(1)
    await expect(assertCanImport('u1')).rejects.toMatchObject({ status: 402, code: 'PRO_REQUIRED', details: { feature: 'import' } })
  })
  test('Pro imports freely', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none, proSource: 'comp' })
    await expect(assertCanImport('u1')).resolves.toBeUndefined()
    expect(prisma.importJob.count).not.toHaveBeenCalled()
  })
  test('failed imports, the sample plan and plans from Claude do not use up the free one', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none })
    prisma.importJob.count.mockResolvedValue(0)
    await assertCanImport('u1')
    expect(prisma.importJob.count.mock.calls[0][0].where).toEqual({
      userId: 'u1',
      status: { not: 'FAILED' },
      OR: [{ parser: null }, { parser: { notIn: ['sample:v1', 'claude-connector:v1'] } }],
    })
  })
})

describe('proViewFor', () => {
  test('counts this month\'s AI imports alongside the free one', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', ...none, proSource: 'comp' })
    prisma.importJob.count.mockResolvedValueOnce(4).mockResolvedValueOnce(2)
    const view = await proViewFor(AUTH, new Date('2026-12-15T10:00:00Z'))
    expect(view).toMatchObject({ pro: true, source: 'comp', freeImportAvailable: false, importsThisMonth: 2 })
    expect(prisma.importJob.count.mock.calls[1][0].where.createdAt).toEqual({ gte: new Date('2026-12-01T00:00:00Z') })
  })
})

describe('toProView', () => {
  test('hides subscription details when not Pro', () => {
    expect(toProView({ ...none, proSource: 'revenuecat', proExpiresAt: new Date('2000-01-01'), proProductId: 'y', proWillRenew: true }, true)).toEqual({
      pro: false, source: null, expiresAt: null, productId: null, inTrial: false, willRenew: false, freeImportAvailable: true, importsThisMonth: 0,
    })
  })
})

describe('RevenueCat webhook', () => {
  test('picks the Steady account ids out of the event', () => {
    expect(webhookUserIds({ event: { app_user_id: AUTH, original_app_user_id: '$RCAnonymousID:abc', aliases: [AUTH, 'x'] } })).toEqual([AUTH])
    expect(webhookUserIds(null)).toEqual([])
  })

  test('is off until the secret is set, then checks it', async () => {
    const send = (auth?: string) =>
      billingRoutes.request('/revenuecat', { method: 'POST', headers: auth ? { authorization: auth } : {}, body: JSON.stringify({ event: { app_user_id: AUTH } }) })
    expect((await send('anything')).status).toBe(404)
    process.env.REVENUECAT_WEBHOOK_AUTH = 'Bearer whsec'
    expect((await send('Bearer wrong')).status).toBe(401)
    prisma.user.findMany.mockResolvedValue([])
    const ok = await send('Bearer whsec')
    expect(ok.status).toBe(200)
    expect(prisma.user.findMany).toHaveBeenCalledWith({ where: { authId: { in: [AUTH] } }, select: { authId: true } })
  })
})
