import { beforeEach, describe, expect, test, vi } from 'vitest'

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  calendarConnection: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), delete: vi.fn() },
}))
vi.mock('../../db/client', () => ({ prisma: db }))

import { seal, unseal } from './seal'
import { busyTimes, clearAccessCache, completeConnect, disconnectCalendar, startConnect } from './index'

process.env.CALENDAR_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64')
process.env.GOOGLE_CALENDAR_CLIENT_ID = 'g-client'
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'g-secret'
process.env.MICROSOFT_CALENDAR_CLIENT_ID = 'm-client'
process.env.MICROSOFT_CALENDAR_CLIENT_SECRET = 'm-secret'

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const idToken = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`

beforeEach(() => {
  vi.clearAllMocks()
  clearAccessCache()
  db.user.findUnique.mockResolvedValue({ id: 'u1' })
})

describe('sealing', () => {
  test('round-trips, and refuses changed text', () => {
    const s = seal('refresh-123')
    expect(s).not.toContain('refresh-123')
    expect(unseal(s)).toBe('refresh-123')
    expect(unseal(s.slice(0, -2) + (s.endsWith('A') ? 'BB' : 'AA'))).toBeNull()
  })
})

describe('connecting', () => {
  test('Google asks only for availability, with PKCE and the fixed return address', async () => {
    const { url } = await startConnect('auth-1', 'google')
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(u.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/calendar.freebusy')
    expect(u.searchParams.get('redirect_uri')).toBe('http://localhost:3000/calendars/oauth/google/callback')
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('access_type')).toBe('offline')

    const state = u.searchParams.get('state')!
    expect(Buffer.from(state, 'base64url').toString('utf8')).not.toContain('"u":"u1"')
    expect(unseal(state)).toContain('"u":"u1"')
  })

  test('Microsoft asks for the basic calendar read and a refresh token', async () => {
    const u = new URL((await startConnect('auth-1', 'microsoft')).url)
    expect(u.searchParams.get('scope')).toBe('openid email offline_access https://graph.microsoft.com/Calendars.ReadBasic')
  })

  test('the callback saves only a sealed refresh token and returns to the app', async () => {
    const { url } = await startConnect('auth-1', 'google')
    const state = new URL(url).searchParams.get('state')!
    const fetch = vi.fn(async () => jsonRes({ access_token: 'a1', expires_in: 3600, refresh_token: 'r1', id_token: idToken({ email: 'you@example.com' }) }))
    const to = await completeConnect('google', { code: 'c1', state }, { fetch: fetch as never })
    expect(to).toBe('steady://calendar?provider=google&status=connected')
    const body = new URLSearchParams(String((fetch.mock.calls[0] as unknown[])[1] && ((fetch.mock.calls[0] as unknown[])[1] as RequestInit).body))
    expect(body.get('code_verifier')).toBeTruthy()
    const saved = db.calendarConnection.upsert.mock.calls[0][0]
    expect(saved.create.accountEmail).toBe('you@example.com')
    expect(saved.create.refreshTokenSeal).not.toContain('r1')
    expect(unseal(saved.create.refreshTokenSeal)).toBe('r1')
  })

  test('a state for another provider, an old state, or a refusal goes back without saving', async () => {
    const state = new URL((await startConnect('auth-1', 'google')).url).searchParams.get('state')!
    expect(await completeConnect('microsoft', { code: 'c', state })).toContain('status=expired')
    expect(await completeConnect('google', { code: 'c', state }, { now: Date.now() + 11 * 60_000 })).toContain('status=expired')
    expect(await completeConnect('google', { error: 'access_denied' })).toContain('status=cancelled')
    expect(db.calendarConnection.upsert).not.toHaveBeenCalled()
  })
})

describe('busy times', () => {
  const from = '2026-11-30T05:00:00.000Z'
  const to = '2026-12-08T05:00:00.000Z'

  test('merges Google and Outlook; Outlook free, all-day and cancelled events are left out', async () => {
    db.calendarConnection.findMany.mockResolvedValue([
      { id: 'c1', userId: 'u1', provider: 'google', refreshTokenSeal: seal('rg') },
      { id: 'c2', userId: 'u1', provider: 'microsoft', refreshTokenSeal: seal('rm') },
    ])
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2.googleapis.com/token') || url.includes('/oauth2/v2.0/token')) return jsonRes({ access_token: 'a', expires_in: 3600 })
      if (url.includes('freeBusy')) {
        expect(JSON.parse(String(init?.body)).items).toEqual([{ id: 'primary' }])
        return jsonRes({ calendars: { primary: { busy: [{ start: '2026-11-30T14:00:00Z', end: '2026-11-30T15:00:00Z' }] } } })
      }
      expect(url).toContain('%24select=start%2Cend%2CshowAs%2CisAllDay%2CisCancelled')
      return jsonRes({
        value: [
          { start: { dateTime: '2026-12-01T13:00:00.0000000' }, end: { dateTime: '2026-12-01T14:30:00.0000000' }, showAs: 'busy' },
          { start: { dateTime: '2026-12-01T16:00:00.0000000' }, end: { dateTime: '2026-12-01T17:00:00.0000000' }, showAs: 'free' },
          { start: { dateTime: '2026-12-02T00:00:00.0000000' }, end: { dateTime: '2026-12-03T00:00:00.0000000' }, showAs: 'busy', isAllDay: true },
          { start: { dateTime: '2026-12-02T09:00:00.0000000' }, end: { dateTime: '2026-12-02T10:00:00.0000000' }, showAs: 'busy', isCancelled: true },
        ],
      })
    })
    const out = await busyTimes('auth-1', from, to, { fetch: fetch as never })
    expect(out.spans.sort((a, b) => a.start.localeCompare(b.start))).toEqual([
      { start: '2026-11-30T14:00:00.000Z', end: '2026-11-30T15:00:00.000Z' },
      { start: '2026-12-01T13:00:00.000Z', end: '2026-12-01T14:30:00.000Z' },
    ])
    expect(out.sources).toHaveLength(2)
    expect(out.sources.every((s) => s.ok)).toBe(true)
  })

  test('a refused sign-in marks the calendar for reconnecting and leaves the others', async () => {
    db.calendarConnection.findMany.mockResolvedValue([{ id: 'c1', userId: 'u1', provider: 'google', refreshTokenSeal: seal('rg') }])
    const fetch = vi.fn(async () => jsonRes({ error: 'invalid_grant' }, 400))
    const out = await busyTimes('auth-1', from, to, { fetch: fetch as never })
    expect(out).toEqual({ spans: [], sources: [{ provider: 'google', ok: false }] })
    expect(db.calendarConnection.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { needsReconnect: true } })
  })

  test('rejects ranges over 15 days', async () => {
    await expect(busyTimes('auth-1', from, '2026-12-30T00:00:00Z')).rejects.toThrow(/15 days/)
  })
})

test('disconnecting Google deletes the row and revokes the token at Google', async () => {
  db.calendarConnection.findUnique.mockResolvedValue({ id: 'c1', provider: 'google', refreshTokenSeal: seal('rg') })
  const fetch = vi.fn(async () => new Response(null, { status: 200 }))
  expect(await disconnectCalendar('auth-1', 'google', { fetch: fetch as never })).toEqual({ disconnected: true, revoked: true })
  expect(db.calendarConnection.delete).toHaveBeenCalledWith({ where: { id: 'c1' } })
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe('https://oauth2.googleapis.com/revoke')
})
