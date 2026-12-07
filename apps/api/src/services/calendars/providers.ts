/**
 * Google Calendar and Microsoft Outlook: sign-in URLs, token exchange, and busy times.
 * Steady asks each for the least it can: Google's availability-only permission on the main
 * calendar, and Microsoft's basic calendar read with only start, end and "show as" selected.
 */

export type Provider = 'google' | 'microsoft'
export const PROVIDERS: Provider[] = ['google', 'microsoft']
export const isProvider = (v: unknown): v is Provider => v === 'google' || v === 'microsoft'

export interface BusySpan {
  start: string
  end: string
}

export interface TokenSet {
  accessToken: string
  expiresIn: number
  refreshToken?: string
  email?: string
}

export class ProviderAuthError extends Error {}

export type Fetch = typeof fetch

interface Config {
  clientId: string
  clientSecret: string
  authorizeUrl: string
  tokenUrl: string
  scopes: string
  extraParams: Record<string, string>
}

export function providerConfig(provider: Provider): Config | null {
  if (provider === 'google') {
    const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID
    const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET
    if (!clientId || !clientSecret) return null
    return {
      clientId,
      clientSecret,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scopes: 'openid email https://www.googleapis.com/auth/calendar.freebusy',

      extraParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' },
    }
  }
  const clientId = process.env.MICROSOFT_CALENDAR_CLIENT_ID
  const clientSecret = process.env.MICROSOFT_CALENDAR_CLIENT_SECRET
  if (!clientId || !clientSecret) return null
  return {
    clientId,
    clientSecret,
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: 'openid email offline_access https://graph.microsoft.com/Calendars.ReadBasic',
    extraParams: { prompt: 'select_account' },
  }
}

export function authorizeUrl(provider: Provider, opts: { redirectUri: string; state: string; codeChallenge: string }): string {
  const cfg = providerConfig(provider)
  if (!cfg) throw new Error(`${provider} calendar sign-in is not configured.`)
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: cfg.scopes,
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: 'S256',
    ...cfg.extraParams,
  })
  return `${cfg.authorizeUrl}?${params}`
}

function emailFromIdToken(idToken: unknown): string | undefined {
  if (typeof idToken !== 'string') return undefined
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>
    const email = payload.email ?? payload.preferred_username
    return typeof email === 'string' ? email : undefined
  } catch {
    return undefined
  }
}

async function tokenRequest(provider: Provider, body: Record<string, string>, f: Fetch): Promise<TokenSet> {
  const cfg = providerConfig(provider)
  if (!cfg) throw new Error(`${provider} calendar sign-in is not configured.`)
  const res = await f(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...body }).toString(),
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof data.access_token !== 'string') {
    if (data.error === 'invalid_grant') throw new ProviderAuthError(`${provider} refused the sign-in.`)
    throw new Error(`${provider} token request failed (${res.status}).`)
  }
  return {
    accessToken: data.access_token,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 3600,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    email: emailFromIdToken(data.id_token),
  }
}

export function exchangeCode(provider: Provider, opts: { code: string; redirectUri: string; codeVerifier: string }, f: Fetch = fetch) {
  return tokenRequest(provider, { grant_type: 'authorization_code', code: opts.code, redirect_uri: opts.redirectUri, code_verifier: opts.codeVerifier }, f)
}

export function refreshAccess(provider: Provider, refreshToken: string, f: Fetch = fetch) {
  return tokenRequest(provider, { grant_type: 'refresh_token', refresh_token: refreshToken }, f)
}

/** Busy blocks on the main Google calendar. Google sends only start and end with this permission. */
async function googleBusy(accessToken: string, from: Date, to: Date, f: Fetch): Promise<BusySpan[]> {
  const res = await f('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: 'primary' }] }),
  })
  if (res.status === 401) throw new ProviderAuthError('google refused the access token.')
  if (!res.ok) throw new Error(`google busy request failed (${res.status}).`)
  const data = (await res.json()) as { calendars?: Record<string, { busy?: { start: string; end: string }[] }> }
  return (data.calendars?.primary?.busy ?? []).map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() }))
}

interface GraphEvent {
  start?: { dateTime?: string }
  end?: { dateTime?: string }
  showAs?: string
  isAllDay?: boolean
  isCancelled?: boolean
}

/** Graph returns UTC times without a zone suffix when asked for UTC. */
const graphTime = (t: string) => new Date(/Z$|[+-]\d\d:\d\d$/.test(t) ? t : `${t}Z`).toISOString()

/**
 * Timed, not-free events on the default Outlook calendar. Only start, end and "show as" are
 * selected, so titles and people never reach Steady. All-day events don't count, as on the phone.
 */
async function microsoftBusy(accessToken: string, from: Date, to: Date, f: Fetch): Promise<BusySpan[]> {
  const params = new URLSearchParams({
    startDateTime: from.toISOString(),
    endDateTime: to.toISOString(),
    $select: 'start,end,showAs,isAllDay,isCancelled',
    $top: '250',
  })
  let url: string | undefined = `https://graph.microsoft.com/v1.0/me/calendarView?${params}`
  const spans: BusySpan[] = []
  for (let page = 0; url && page < 4; page++) {
    const res: Response = await f(url, { headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.timezone="UTC"' } })
    if (res.status === 401) throw new ProviderAuthError('microsoft refused the access token.')
    if (!res.ok) throw new Error(`microsoft busy request failed (${res.status}).`)
    const data = (await res.json()) as { value?: GraphEvent[]; '@odata.nextLink'?: string }
    for (const e of data.value ?? []) {
      if (e.isAllDay || e.isCancelled || e.showAs === 'free') continue
      if (!e.start?.dateTime || !e.end?.dateTime) continue
      spans.push({ start: graphTime(e.start.dateTime), end: graphTime(e.end.dateTime) })
    }
    url = data['@odata.nextLink']
  }
  return spans
}

export function fetchBusy(provider: Provider, accessToken: string, from: Date, to: Date, f: Fetch = fetch) {
  return provider === 'google' ? googleBusy(accessToken, from, to, f) : microsoftBusy(accessToken, from, to, f)
}

/**
 * Tells the provider Steady no longer has access. Google has a revoke endpoint. Microsoft has
 * none for a single app's token; the person removes Steady at account.microsoft.com, and the
 * token we drop expires on its own.
 */
export async function revokeToken(provider: Provider, refreshToken: string, f: Fetch = fetch): Promise<boolean> {
  if (provider !== 'google') return false
  try {
    const res = await f('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }).toString(),
    })
    return res.ok
  } catch {
    return false
  }
}
