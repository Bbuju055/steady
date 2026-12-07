/**
 * Planned warm-up sets: a short ramp up to the first working set. They are logged as warm-ups
 * (never counted as working sets), and the ramp depends only on how many the plan asks for.
 */

/** Share of the working weight for each warm-up, by how many are planned. */
const RAMP: Record<number, number[]> = {
  1: [0.6],
  2: [0.5, 0.75],
  3: [0.4, 0.6, 0.8],
  4: [0.4, 0.55, 0.7, 0.85],
}

const REPS: Record<number, number[]> = {
  1: [5],
  2: [8, 5],
  3: [8, 5, 3],
  4: [8, 5, 3, 2],
}

/** Rest between warm-ups, and after the last one before the first working set. */
export const WARMUP_REST_SECONDS = 60

export interface WarmupStep {
  weight: number
  reps: number

  share: number
}

/**
 * The warm-up ramp for `count` warm-ups before a working weight of `working`, rounded to the
 * weight step. Bodyweight moves (working 0) get reps only.
 */
export function warmupRamp(count: number, working: number, step: number): WarmupStep[] {
  const n = Math.max(0, Math.min(4, Math.round(count)))
  if (!n) return []
  return RAMP[n].map((share, i) => ({
    share,
    reps: REPS[n][i],
    weight: working > 0 ? Math.max(0, Math.round((working * share) / step) * step) : 0,
  }))
}

/** "50% × 8, 75% × 5" for the plan editor. */
export function rampPreview(count: number) {
  return warmupRamp(count, 0, 1)
    .map((s) => `${Math.round(s.share * 100)}% × ${s.reps}`)
    .join(', ')
}
