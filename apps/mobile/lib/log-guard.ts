/**
 * The big Log button sits in the same place on the set screen and on rest, so the screen can
 * change under a finger that is still tapping. A tap that lands within this long of the button
 * changing what it logs was aimed at the button before it; it is ignored instead of logging a set
 * nobody did. Deliberate quick logging (a third of a second a tap and slower) still goes through.
 */
export const SETTLE_MS = 250

export interface LogTarget {
  key: string

  since: number
}

/** Track what the Log button logs; a new key restarts the settle time. */
export function track(prev: LogTarget | null, key: string, now: number): LogTarget {
  return prev && prev.key === key ? prev : { key, since: now }
}

/** Whether a tap now is for the button as it is shown. */
export function settled(target: LogTarget | null, now: number): boolean {
  return !target || now - target.since >= SETTLE_MS
}

/**
 * Where the workout goes after a set: the next row (after this one, wrapping) that still has
 * sets to do, or null when this row has more sets or nothing is left. `sets` must already
 * include the set just logged.
 */
export function nextRow<T extends { id: string; sets: number }>(items: T[], cursor: number, sets: Record<string, unknown[] | undefined>): number | null {
  const current = items[cursor]
  if (!current || (sets[current.id]?.length ?? 0) < current.sets) return null
  const ordered = [...items.slice(cursor + 1), ...items.slice(0, cursor)]
  const after = ordered.find((e) => (sets[e.id]?.length ?? 0) < e.sets)
  return after ? items.indexOf(after) : null
}
