import { describe, expect, it } from 'vitest'
import exercisesJson from './demo/exercises.json'
import { FIGURE_SPECS } from '../components/figure3d/specs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Exercise } from './api'
import { matchesFilter, planDays, search, sectioned, similar, type LibraryItem } from './library'

const all = exercisesJson as unknown as Exercise[]
const items: LibraryItem[] = all.map((e) => ({ ...e, custom: false, inPlan: e.slug === 'lat-pulldown' }))
const names = (list: { name: string }[]) => list.map((e) => e.name)

describe('search', () => {
  it('ranks names that start with the query first', () => {
    expect(names(search(items, 'dead')).slice(0, 1)).toEqual(['Dead Bug'])
  })
  it('finds short names people write', () => {
    expect(names(search(items, 'rdl'))).toEqual(['Dumbbell Romanian Deadlift', 'Romanian Deadlift'])
    expect(names(search(items, 'ohp'))).toEqual(['Overhead Press'])
  })
  it('finds by muscle group and equipment', () => {
    expect(search(items, 'glute').length).toBeGreaterThan(10)
    expect(search(items, 'cable').every((e) => e.equipment.includes('cable') || e.name.toLowerCase().includes('cable'))).toBe(true)
  })
  it('returns nothing for nonsense', () => {
    expect(search(items, 'zzqx')).toEqual([])
  })
})

describe('filters', () => {
  it('combines a muscle group with equipment', () => {
    const hits = items.filter((e) => matchesFilter(e, 'Back', new Set(['Cable'])))
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((e) => e.equipment.includes('cable'))).toBe(true)
  })
  it('bodyweight means no more than a bar, bench or box', () => {
    const hits = names(items.filter((e) => matchesFilter(e, 'All', new Set(['Bodyweight']))))
    expect(hits).toContain('Push-Up')
    expect(hits).toContain('Pull-Up')
    expect(hits).not.toContain('Goblet Squat')
  })
  it('muscle groups match on the main muscles only', () => {
    expect(names(items.filter((e) => matchesFilter(e, 'Back', new Set())))).not.toContain('Barbell Back Squat')
  })
  it('your plan shows only what you train', () => {
    expect(names(items.filter((e) => matchesFilter(e, 'Your plan', new Set())))).toEqual(['Lat Pulldown'])
  })
})

describe('sections and similar', () => {
  it('puts every exercise in exactly one section', () => {
    expect(sectioned(items).reduce((n, s) => n + s.items.length, 0)).toBe(items.length)
  })
  it('suggests the same movement first', () => {
    const row = items.find((e) => e.slug === 'seated-cable-row')!
    expect(similar(row, items).every((e) => e.movementPattern === 'pull_h')).toBe(true)
  })
})

describe('plan days', () => {
  it('names fixed days by weekday and rotation days by number', () => {
    const session = (id: string, weekday: number | null, dayIndex: number) => ({ id, name: id, weekday, dayIndex, kind: 'TRAINING', exercises: [] })
    expect(planDays({ scheduleMode: 'FIXED', sessions: [session('a', 5, 0)] } as never)[0].day).toBe('Saturday')

    expect(planDays({ scheduleMode: 'ROTATION', sessions: [session('c', null, 4), session('b', null, 2)] } as never).map((d) => d.day)).toEqual(['Day 1', 'Day 2'])
  })
})

it('every bundled 3D figure has a thumbnail (run scripts/figure-thumbs/render.mjs after changing specs)', () => {
  const source = readFileSync(join(__dirname, '../components/figure3d/thumbs.ts'), 'utf8')
  const thumbs = [...source.matchAll(/^ {2}'([a-z0-9-]+)': require/gm)].map((m) => m[1])
  expect(thumbs.sort()).toEqual(Object.keys(FIGURE_SPECS).sort())
})
