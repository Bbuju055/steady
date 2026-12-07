import * as SecureStore from 'expo-secure-store'
import { useWorkout, type PendingCall } from './workout-store'

/**
 * A second copy of the sets that haven't reached the server yet, kept in the iPhone's keychain.
 * The app's own storage is deleted with the app; the keychain is not. So if Steady is deleted
 * and installed again mid-workout (or its storage is lost), the unsent sets come back and are
 * sent once the same account signs in. Each call carries its idempotency key, so a set the
 * server already has is never doubled.
 */

const PREFIX = 'steady.unsent'
/** iOS keychain values stay small; the queue is split into pieces this size. */
const CHUNK = 1800
const MAX_CHUNKS = 24

interface Kept {
  owner: string
  calls: PendingCall[]
}

export function encode(kept: Kept): string[] {
  const text = JSON.stringify(kept)
  const parts: string[] = []
  for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK))
  return parts
}

export function decode(parts: (string | null)[]): Kept | null {
  if (parts.some((p) => p === null)) return null
  try {
    const kept = JSON.parse(parts.join('')) as Kept
    if (!kept || typeof kept.owner !== 'string' || !Array.isArray(kept.calls)) return null
    return kept
  } catch {
    return null
  }
}

async function write(kept: Kept | null) {
  const parts = kept && kept.calls.length ? encode(kept) : []
  if (parts.length > MAX_CHUNKS) return // A queue this long is far beyond one workout; the app copy stays.
  const before = Number((await SecureStore.getItemAsync(`${PREFIX}.count`)) ?? 0) || 0
  for (let i = 0; i < parts.length; i++) await SecureStore.setItemAsync(`${PREFIX}.${i}`, parts[i])
  await SecureStore.setItemAsync(`${PREFIX}.count`, String(parts.length))
  for (let i = parts.length; i < before; i++) await SecureStore.deleteItemAsync(`${PREFIX}.${i}`)
}

async function read(): Promise<Kept | null> {
  const count = Number((await SecureStore.getItemAsync(`${PREFIX}.count`)) ?? 0) || 0
  if (!count || count > MAX_CHUNKS) return null
  const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${PREFIX}.${i}`)))
  return decode(parts)
}

let owner: string | null = null
let queued: Promise<void> = Promise.resolve()

/** Mirrors the queue into the keychain from now on, for this account. */
export function keepSafeFor(userId: string) {
  owner = userId
  save()
}

function save() {
  if (!owner) return
  const kept: Kept = { owner, calls: useWorkout.getState().pending }
  // One write at a time, in order, so the keychain always ends with the latest queue.
  queued = queued.then(() => write(kept)).catch(() => undefined)
}

let watching = false
/** Starts mirroring; call once at launch. */
export function startKeepSafe() {
  if (watching) return
  watching = true
  useWorkout.subscribe((s, prev) => {
    if (s.pending !== prev.pending) save()
  })
}

/**
 * After sign-in: if the app's storage lost this account's unsent sets (a reinstall), put the
 * keychain copy back in the queue. Returns how many sets came back.
 */
export async function recoverFor(userId: string): Promise<number> {
  const kept = await read().catch(() => null)
  if (!kept || kept.owner !== userId || !kept.calls.length) return 0
  const have = new Set(useWorkout.getState().pending.map((c) => c.key))
  const missing = kept.calls.filter((c) => !have.has(c.key))
  if (!missing.length) return 0
  useWorkout.setState((s) => ({ pending: [...missing, ...s.pending] }))
  return missing.filter((c) => (c.kind ?? 'log') === 'log').length
}
