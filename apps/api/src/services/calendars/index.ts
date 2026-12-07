import { createHash, randomBytes } from 'node:crypto'
import { prisma } from '../../db/client'
import { ServiceError } from '../tool-core'
import { seal, unseal } from './seal'
import {
  authorizeUrl,
  exchangeCode,
  fetchBusy,
  isProvider,
  PROVIDERS,
  providerConfig,
  ProviderAuthError,
  refreshAccess,
  revokeToken,
  type BusySpan,
  type Fetch,
  type Provider,
} from './providers'

export { isProvider, type Provider, type BusySpan }

/** Where Google and Microsoft send the person back. Registered with both, so it is fixed. */
export function redirectUri(provider: Provider) {
  const base = (process.env.CALENDAR_OAUTH_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
  return `${base}/calendars/oauth/${provider}/callback`
}

/** Back into the app, which closes the sign-in sheet. */
export const APP_RETURN_URL = 'steady://calendar'

const STATE_TTL_MS = 10 * 60_000
const MAX_RANGE_MS = 15 * 24 * 3_600_000

interface SignInState {
  u: string
  p: Provider
  v: string // PKCE verifier, sealed so it never shows in the browser
  e: number
}

async function userIdOf(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user.id
}

/** Which services this server can connect, and the person's connections. */
export async function listCalendars(authId: string) {
  const userId = await userIdOf(authId)
  const rows = await prisma.calendarConnection.findMany({ where: { userId }, orderBy: { connectedAt: 'asc' } })
  return {
    available: PROVIDERS.filter((p) => providerConfig(p) !== null),
    connections: rows.map((r) => ({
      provider: r.provider as Provider,
      accountEmail: r.accountEmail,
      connectedAt: r.connectedAt.toISOString(),
      lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
      needsReconnect: r.needsReconnect,
    })),
  }
}

/** The provider's sign-in page for this person, with a sealed state that expires in 10 minutes. */
export async function startConnect(authId: string, provider: Provider, now = Date.now()) {
  if (!providerConfig(provider)) throw new ServiceError('FORBIDDEN_CAPABILITY', 'This calendar can’t be connected yet.', 409)
  const userId = await userIdOf(authId)
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = seal(JSON.stringify({ u: userId, p: provider, v: verifier, e: now + STATE_TTL_MS } satisfies SignInState))
  return { url: authorizeUrl(provider, { redirectUri: redirectUri(provider), state, codeChallenge: challenge }), returnUrl: APP_RETURN_URL }
}

function readState(raw: string | undefined, provider: Provider, now: number): SignInState | null {
  if (!raw) return null
  const text = unseal(raw)
  if (!text) return null
  try {
    const s = JSON.parse(text) as SignInState
    return s.p === provider && typeof s.u === 'string' && typeof s.v === 'string' && s.e > now ? s : null
  } catch {
    return null
  }
}

/**
 * The provider sent the person back. Exchanges the code, keeps only the sealed refresh token,
 * and returns where to send the person: back into the app, with how it went.
 */
export async function completeConnect(
  provider: Provider,
  query: { code?: string; state?: string; error?: string },
  opts: { now?: number; fetch?: Fetch } = {}
): Promise<string> {
  const back = (status: string) => `${APP_RETURN_URL}?provider=${provider}&status=${status}`
  if (query.error) return back(query.error === 'access_denied' ? 'cancelled' : 'error')
  const state = readState(query.state, provider, opts.now ?? Date.now())
  if (!state || !query.code) return back('expired')
  try {
    const tokens = await exchangeCode(provider, { code: query.code, redirectUri: redirectUri(provider), codeVerifier: state.v }, opts.fetch)
    if (!tokens.refreshToken) return back('error')
    const data = { accountEmail: tokens.email ?? null, refreshTokenSeal: seal(tokens.refreshToken), connectedAt: new Date(), needsReconnect: false, lastCheckedAt: null }
    await prisma.calendarConnection.upsert({
      where: { userId_provider: { userId: state.u, provider } },
      create: { userId: state.u, provider, ...data },
      update: data,
    })
    accessCache.delete(`${state.u}:${provider}`)
    return back('connected')
  } catch (err) {
    console.error(`calendar connect (${provider}) failed:`, (err as Error).message)
    return back('error')
  }
}

/** Short-lived access tokens, kept in memory only. */
const accessCache = new Map<string, { token: string; expiresAt: number }>()

async function accessTokenFor(row: { id: string; userId: string; provider: string; refreshTokenSeal: string }, f?: Fetch) {
  const provider = row.provider as Provider
  const cacheKey = `${row.userId}:${provider}`
  const cached = accessCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token
  const refreshToken = unseal(row.refreshTokenSeal)
  if (!refreshToken) throw new ProviderAuthError('The saved sign-in can’t be read.')
  const tokens = await refreshAccess(provider, refreshToken, f)
  accessCache.set(cacheKey, { token: tokens.accessToken, expiresAt: Date.now() + tokens.expiresIn * 1000 })
  // Microsoft hands out a new refresh token as it goes; keep the newest.
  if (tokens.refreshToken && tokens.refreshToken !== refreshToken) {
    await prisma.calendarConnection.update({ where: { id: row.id }, data: { refreshTokenSeal: seal(tokens.refreshToken) } })
  }
  return tokens.accessToken
}

/**
 * Busy times from every connected calendar between `from` and `to`. Nothing here is stored. A
 * calendar that fails is left out and reported, so one broken connection never blanks the week.
 */
export async function busyTimes(authId: string, fromIso: string, toIso: string, opts: { fetch?: Fetch } = {}) {
  const from = new Date(fromIso)
  const to = new Date(toIso)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from || to.getTime() - from.getTime() > MAX_RANGE_MS) {
    throw new ServiceError('VALIDATION_FAILED', 'from and to must be ISO times, at most 15 days apart.', 400)
  }
  const userId = await userIdOf(authId)
  const rows = await prisma.calendarConnection.findMany({ where: { userId, needsReconnect: false } })
  const spans: BusySpan[] = []
  const sources: { provider: Provider; ok: boolean }[] = []
  await Promise.all(
    rows.map(async (row) => {
      const provider = row.provider as Provider
      try {
        const token = await accessTokenFor(row, opts.fetch)
        spans.push(...(await fetchBusy(provider, token, from, to, opts.fetch)))
        sources.push({ provider, ok: true })
        await prisma.calendarConnection.update({ where: { id: row.id }, data: { lastCheckedAt: new Date() } })
      } catch (err) {
        sources.push({ provider, ok: false })
        accessCache.delete(`${row.userId}:${provider}`)
        if (err instanceof ProviderAuthError) {
          await prisma.calendarConnection.update({ where: { id: row.id }, data: { needsReconnect: true } })
        } else {
          console.error(`calendar busy (${provider}) failed:`, (err as Error).message)
        }
      }
    })
  )
  return { spans, sources }
}

/** Forgets the connection and, for Google, revokes Steady's access there too. */
export async function disconnectCalendar(authId: string, provider: Provider, opts: { fetch?: Fetch } = {}) {
  const userId = await userIdOf(authId)
  const row = await prisma.calendarConnection.findUnique({ where: { userId_provider: { userId, provider } } })
  if (!row) return { disconnected: true, revoked: false }
  await prisma.calendarConnection.delete({ where: { id: row.id } })
  accessCache.delete(`${userId}:${provider}`)
  const token = unseal(row.refreshTokenSeal)
  return { disconnected: true, revoked: token ? await revokeToken(provider, token, opts.fetch) : false }
}

/** Before an account is deleted: revoke every calendar sign-in. The rows go with the account. */
export async function revokeAllCalendars(userId: string, opts: { fetch?: Fetch } = {}) {
  const rows = await prisma.calendarConnection.findMany({ where: { userId } })
  await Promise.all(
    rows.map(async (row) => {
      accessCache.delete(`${userId}:${row.provider}`)
      const token = unseal(row.refreshTokenSeal)
      if (token && isProvider(row.provider)) await revokeToken(row.provider, token, opts.fetch)
    })
  )
}

/** For tests. */
export function clearAccessCache() {
  accessCache.clear()
}
