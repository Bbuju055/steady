import { describe, expect, it } from 'vitest'
import type { Plan, Session } from './api'
import { buildWidgetData } from './widget-data'

const ex = (name: string) => ({ id: name, exerciseId: name, customName: null, exercise: { name } }) as unknown as Session['exercises'][number]
const session = (id: string, name: string, weekday: number | null, kind = 'TRAINING', n = 5): Session =>
  ({ id, name, weekday, kind, dayIndex: weekday ?? 0, estimatedMinutes: 60, exercises: Array.from({ length: n }, (_, i) => ex(`${name} ${i + 1}`)) }) as unknown as Session

const plan = (mode: 'FIXED' | 'ROTATION'): Plan =>
  ({ name: 'V2', scheduleMode: mode, weekStartsOn: 0, weekMoves: [], daysPerWeek: 3, sessions: [session('a', 'Push', 0), session('b', 'Pull', 2), session('r', 'Rest', 6, 'REST', 0)] }) as unknown as Plan

const wed = new Date('2026-11-25T09:00:00')

describe('buildWidgetData', () => {
  it('lays out the next seven days of a fixed week, counting this week’s workouts', () => {
    const d = buildWidgetData(plan('FIXED'), null, [{ sessionId: 'a', completedAt: '2026-11-23T18:00:00' }, { sessionId: 'b', completedAt: '2026-11-20T18:00:00' }], wed)
    expect(d.weekStart).toBe('2026-11-23')
    expect(d.done).toBe(1)
    expect(d.doneDates).toEqual(['2026-11-23', '2026-11-20'])
    expect(d.days.map((x) => [x.date, x.kind, x.name])).toEqual([
      ['2026-11-25', 'TRAINING', 'Pull'],
      ['2026-11-26', 'NONE', ''],
      ['2026-11-27', 'NONE', ''],
      ['2026-11-28', 'NONE', ''],
      ['2026-11-29', 'REST', 'Rest'],
      ['2026-11-30', 'TRAINING', 'Push'],
      ['2026-12-01', 'NONE', ''],
    ])
    expect(d.days[0].exercises).toEqual(['Pull 1', 'Pull 2', 'Pull 3', 'Pull 4'])
    expect(d.days[0].count).toBe(5)
  })

  it('leaves days empty in a rotation and gives the next session instead', () => {
    const p = plan('ROTATION')
    const d = buildWidgetData(p, p.sessions[1], [], wed)
    expect(d.mode).toBe('ROTATION')
    expect(d.days.every((x) => x.kind === 'NONE')).toBe(true)
    expect(d.next).toMatchObject({ name: 'Pull', minutes: 60, count: 5 })
  })

  it('shows a day as covered when its session was done before a moved week start', () => {
    const p = { ...plan('FIXED'), weekStartsOn: 2, weekAnchor: { carried: 1, from: '2026-11-23', to: '2026-11-25' } } as unknown as Plan
    const d = buildWidgetData(p, p.sessions[0], [{ sessionId: 'b', completedAt: '2026-11-23T18:00:00' }], wed)
    expect(d.days[0]).toMatchObject({ date: '2026-11-25', kind: 'NONE' })
    expect(d.done).toBe(1)
    expect(d.days[5]).toMatchObject({ date: '2026-11-30', kind: 'TRAINING', name: 'Push' })
  })
})
