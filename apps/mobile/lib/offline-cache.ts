import AsyncStorage from '@react-native-async-storage/async-storage'
import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * Keeps the last good copy of what Today and a workout need (your plan, your sessions, your
 * account, whether you have Pro) on the phone, so the app opens and a workout starts or resumes with no signal.
 * Fresh data still loads as usual; this copy only fills in until it does.
 */

const STORAGE_KEY = 'steady.offline.v1'

const MAX_AGE_MS = 14 * 24 * 3_600_000

interface Saved {
  savedAt: number
  entries: { key: QueryKey; data: unknown; updatedAt: number }[]
}

/** Which queries are worth keeping: the plan context, the account, Pro, and single sessions. */
export function keepOffline(key: QueryKey): boolean {
  const head = key[0]
  return head === 'context' || head === 'me' || head === 'pro' || (head === 'session' && typeof key[1] === 'string' && key[1].length > 0)
}

/** What gets written: the newest successful data of each kept query. */
export function snapshotOf(entries: { key: QueryKey; data: unknown; updatedAt: number }[], now = Date.now()): Saved {
  return { savedAt: now, entries: entries.filter((e) => keepOffline(e.key) && e.data !== undefined) }
}

/** What gets read back: nothing if it is missing, malformed or too old. */
export function readSnapshot(raw: string | null, now = Date.now()): Saved['entries'] {
  if (!raw) return []
  try {
    const saved = JSON.parse(raw) as Saved
    if (!saved || typeof saved.savedAt !== 'number' || !Array.isArray(saved.entries)) return []
    if (now - saved.savedAt > MAX_AGE_MS) return []
    return saved.entries.filter((e) => e && Array.isArray(e.key) && keepOffline(e.key) && e.data !== undefined)
  } catch {
    return []
  }
}

let timer: ReturnType<typeof setTimeout> | null = null
let cleared = false

/**
 * Fills the query client from the saved copy (marked as old, so it refetches straight away),
 * then saves again whenever a kept query loads. Resolves once the copy is in place.
 */
export async function startOfflineCache(qc: QueryClient): Promise<() => void> {
  try {
    for (const e of readSnapshot(await AsyncStorage.getItem(STORAGE_KEY))) {
      // Never overwrite anything that already loaded fresh.
      if (qc.getQueryData(e.key) === undefined) qc.setQueryData(e.key, e.data, { updatedAt: Math.min(e.updatedAt, Date.now() - 60 * 60_000) })
    }
  } catch {
    // Storage unavailable: the app works as before, online only.
  }
  const save = () => {
    timer = null
    if (cleared) return
    const entries = qc
      .getQueryCache()
      .getAll()
      .filter((q) => q.state.status === 'success' && keepOffline(q.queryKey))
      .map((q) => ({ key: q.queryKey, data: q.state.data, updatedAt: q.state.dataUpdatedAt }))
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(snapshotOf(entries))).catch(() => undefined)
  }
  return qc.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || !keepOffline(event.query.queryKey)) return
    cleared = false
    if (!timer) timer = setTimeout(save, 1500)
  })
}

/** On sign-out: the next person on this phone starts clean. */
export async function clearOfflineCache() {
  cleared = true
  if (timer) clearTimeout(timer)
  timer = null
  await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined)
}
