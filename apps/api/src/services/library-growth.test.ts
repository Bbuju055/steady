import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../db/client', () => ({ prisma: {} }))

import { FIGURE_SPECS } from '../../../mobile/components/figure3d/specs'
import { checkDraftSpec, cleanCustomName, isLibraryReviewer } from './library-growth'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('library growth', () => {
  it('runs the same figure code as the app', () => {
    for (const f of ['rig.ts', 'skeleton.ts', 'figure-check.ts']) {
      expect(read(`./figures/${f}`), f).toBe(read(`../../../mobile/components/figure3d/${f}`))
    }
  })

  it('passes a reviewed figure and catches one through a box', () => {
    const stand = FIGURE_SPECS['lateral-raise']
    expect(checkDraftSpec(stand)).toEqual([])
    const through = { ...stand, props: [{ kind: 'box', at: [0, 0.4, 0], size: [0.6, 0.3, 0.3] }] }
    expect(checkDraftSpec(through).some((p) => p.includes('goes through box 0'))).toBe(true)
    expect(checkDraftSpec({ nonsense: true })[0]).toMatch(/could not be posed|goes/)
  })

  it('drops the per-person suffix from custom names', () => {
    expect(cleanCustomName('Copenhagen plank · 5678')).toBe('Copenhagen plank')
    expect(cleanCustomName('Pallof Press')).toBe('Pallof Press')
  })

  it('only listed people review', () => {
    process.env.LIBRARY_REVIEWER_AUTH_IDS = 'a, b'
    expect([isLibraryReviewer('b'), isLibraryReviewer('c'), isLibraryReviewer(undefined)]).toEqual([true, false, false])
  })
})
