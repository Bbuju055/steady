/**
 * Weights and reps must be plain numbers before they reach the workout store.
 * A tap handler wired straight to a function with default arguments hands it the
 * press event instead, and rendering that object crashes the app.
 */
export function safeNumber(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

type Weighted = { weight?: unknown; reps?: unknown }

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const okEntry = (x: Weighted) => isNum(x.reps) && (x.weight === undefined || isNum(x.weight))

/**
 * Drops saved sets, extras and queued calls whose weight or reps are not numbers,
 * so a phone holding a bad saved set still opens the workout cleanly.
 */
export function cleanSaved<S extends { sets?: Record<string, Weighted[]>; extras?: Record<string, Weighted[]>; pending?: Weighted[] }>(saved: S): S {
  const cleanMap = (m?: Record<string, Weighted[]>) =>
    m ? Object.fromEntries(Object.entries(m).map(([k, list]) => [k, (list ?? []).filter((x) => isNum(x.weight) && isNum(x.reps))])) : m
  // Only touch keys that were saved. A fresh install saves nothing, and writing undefined
  // over the store's empty defaults would break the first set logged.
  const out = { ...saved }
  if (saved.sets) out.sets = cleanMap(saved.sets)
  if (saved.extras) out.extras = cleanMap(saved.extras)
  // Queued removals carry no reps; only check the fields a call actually has.
  if (saved.pending) out.pending = saved.pending.filter((c) => (c.reps === undefined ? c.weight === undefined || isNum(c.weight) : okEntry(c)))
  return out
}
