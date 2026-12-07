import { describe, expect, it } from 'vitest'
import { rampPreview, warmupRamp } from './warmups'

describe('warmupRamp', () => {
  it('ramps two warm-ups to 50% and 75%, rounded to the step', () => {
    expect(warmupRamp(2, 225, 5)).toEqual([
      { share: 0.5, reps: 8, weight: 115 },
      { share: 0.75, reps: 5, weight: 170 },
    ])
  })
  it('gives bodyweight moves reps only', () => {
    expect(warmupRamp(1, 0, 5)).toEqual([{ share: 0.6, reps: 5, weight: 0 }])
  })
  it('has nothing for zero and clamps above four', () => {
    expect(warmupRamp(0, 100, 5)).toEqual([])
    expect(warmupRamp(9, 100, 5)).toHaveLength(4)
  })
  it('describes the ramp for the editor', () => {
    expect(rampPreview(3)).toBe('40% × 8, 60% × 5, 80% × 3')
  })
})
