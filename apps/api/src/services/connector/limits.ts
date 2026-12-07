import { ServiceError } from '../tool-core'

/** Limits for outside apps using the connector. Claude runs on the person's own plan, so these guard our API, not AI spend. */
export const CONNECTOR_LIMITS = {
  callsPerHour: Number(process.env.CONNECTOR_CALLS_PER_HOUR ?? '120'),

  proposalsPerDay: Number(process.env.CONNECTOR_PROPOSALS_PER_DAY ?? '20'),

  maxPending: 3,
}

/** Supabase user ids of read-only demo accounts. */
export function demoAuthIds(): Set<string> {
  return new Set((process.env.DEMO_AUTH_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean))
}

export const isDemoAuthId = (authId: string) => demoAuthIds().has(authId)

// In memory: one API instance today. A restart resets the window, which only ever loosens it.
const calls = new Map<string, number[]>()

export function assertCallRate(authId: string, now = Date.now()) {
  const hourAgo = now - 60 * 60 * 1000
  const recent = (calls.get(authId) ?? []).filter((t) => t > hourAgo)
  if (recent.length >= CONNECTOR_LIMITS.callsPerHour) {
    calls.set(authId, recent)
    const retryInMinutes = Math.max(1, Math.ceil((recent[0] + 60 * 60 * 1000 - now) / 60_000))
    throw new ServiceError('RATE_LIMITED', `Too many Steady requests this hour. Try again in about ${retryInMinutes} minutes.`, 429, { retryInMinutes }, true)
  }
  recent.push(now)
  calls.set(authId, recent)
  if (calls.size > 10_000) {
    for (const [key, times] of calls) if (!times.some((t) => t > hourAgo)) calls.delete(key)
  }
}

/** For tests. */
export function resetCallRate() {
  calls.clear()
}
