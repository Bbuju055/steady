import { describe, expect, it } from 'vitest'
import { checkFigure } from './figure-check'
import type { FigureSpec } from './rig'
import { FIGURE_SPECS } from './specs'

describe('exercise figures', () => {
  for (const [slug, spec] of Object.entries(FIGURE_SPECS)) {
    it(`${slug}: no clipping, contacts held`, () => {
      const problems = checkFigure(spec).map((p) => `${p.what} by ${p.mm} mm at t=${p.t.toFixed(2)}`)
      expect(problems).toEqual([])
    })
  }

  it('the checker catches a limb through a bench', () => {
    const bad: FigureSpec = {
      says: 'test',
      anchor: { point: 'feet' },
      props: [{ kind: 'box', at: [0, 0.4, 0], size: [0.6, 0.3, 0.3] }],
      a: { armR: { flex: 0, elbow: 0 }, legR: { flex: 0, knee: 0 } },
      b: { armR: { flex: 0, elbow: 0 }, legR: { flex: 0, knee: 0 } },
    }
    expect(checkFigure(bad).some((p) => p.what.includes('goes through box 0'))).toBe(true)
  })
})

