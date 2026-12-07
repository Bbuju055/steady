import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { assignWeekdays, dateKey, missedSlots, nextSession, nextUp, parseWeekAnchor, parseWeekChanges, parseWeekMoves, parseWeekSkips, planWeek, slotState, startOfWeek, weekdayThisWeek, weekOrder, weekSlots, wallClock, workoutTime, type ScheduleSession, type WeekChange } from './schedule'

// Local-time dates. 2026-11-28 is a Saturday, 2026-11-30 a Monday.
const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h)

const sessions: ScheduleSession[] = [
  { id: 'd1', dayIndex: 0, weekday: 0, kind: 'TRAINING' },
  { id: 'd2', dayIndex: 1, weekday: 1, kind: 'TRAINING' },
  { id: 'd3', dayIndex: 2, weekday: 2, kind: 'TRAINING' },
  { id: 'd4', dayIndex: 3, weekday: 3, kind: 'TRAINING' },
  { id: 'd5', dayIndex: 4, weekday: 4, kind: 'TRAINING' },
  { id: 'r1', dayIndex: 5, weekday: 5, kind: 'REST' },
  { id: 'r2', dayIndex: 6, weekday: 6, kind: 'REST' },
]

describe('weekOrder and startOfWeek', () => {
  it('starts the week on the chosen day', () => {
    expect(weekOrder(5)).toEqual([5, 6, 0, 1, 2, 3, 4])
    expect(weekOrder(undefined)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('finds the most recent start day at midnight', () => {
    expect(startOfWeek(at(2026, 12, 1), 5)).toEqual(new Date(2026, 10, 28))
    expect(startOfWeek(at(2026, 11, 28), 5)).toEqual(new Date(2026, 10, 28))
    expect(startOfWeek(at(2026, 11, 29), 0)).toEqual(new Date(2026, 10, 23))
  })
})

describe('nextSession, fixed days', () => {
  it("returns today's session", () => {
    expect(nextSession({ sessions }, [], at(2026, 12, 1))?.id).toBe('d2')
  })

  it('skips a session already done this week and moves to the next day', () => {
    const done = [{ sessionId: 'd2', completedAt: at(2026, 12, 1, 7) }]
    expect(nextSession({ sessions }, done, at(2026, 12, 1, 18))?.id).toBe('d3')
  })

  it('never returns a rest day or a missed one; with the week done it gives next week’s first', () => {
    const done = [{ sessionId: 'd1', completedAt: at(2026, 11, 23) }]
    const next = nextUp({ sessions }, done, at(2026, 11, 28))
    expect(next?.session.id).toBe('d1')
    expect(next?.date).toEqual(new Date(2026, 10, 30))
    expect(missedSlots({ sessions }, done, at(2026, 11, 28), 7).map((s) => s.session.id)).toEqual(['d5', 'd4', 'd3', 'd2'])
  })

  it('counts the week from the chosen start day', () => {
    const plan = {
      weekStartsOn: 5,
      sessions: sessions.map((s) => ({ ...s, weekday: [5, 6, 1, 2, 3, 0, 4][s.dayIndex] })),
    }

    const done = [{ sessionId: 'd1', completedAt: at(2026, 11, 21) }]
    expect(nextSession(plan, done, at(2026, 11, 28))?.id).toBe('d1')

    const doneNow = [{ sessionId: 'd1', completedAt: at(2026, 11, 28, 8) }]
    expect(nextSession(plan, doneNow, at(2026, 11, 28, 20))?.id).toBe('d2')
  })
})

describe('a workout counts on the day it started', () => {
  const plan = {
    weekStartsOn: 5,
    sessions: sessions.map((s) => ({ ...s, weekday: [5, 6, 0, 2, 3, 4, 1][s.dayIndex] })),
  }

  it('uses the start time, and ignores workouts still going', () => {
    expect(workoutTime({ sessionId: 'd1', startedAt: at(2026, 12, 2, 23), completedAt: at(2026, 12, 3, 0) })).toBe(at(2026, 12, 2, 23).getTime())
    expect(workoutTime({ sessionId: 'd1', completedAt: at(2026, 12, 3, 0) })).toBe(at(2026, 12, 3, 0).getTime())
    expect(workoutTime({ sessionId: 'd1', startedAt: at(2026, 12, 2, 23), completedAt: null })).toBeNull()
  })

  it('a catch-up started on the last night of the week stays in that week when it ends after midnight', () => {
    const done = [{ sessionId: 'd4', startedAt: new Date(2026, 11, 4, 23, 30), completedAt: new Date(2026, 11, 5, 0, 20) }]

    expect(nextSession(plan, done, at(2026, 12, 9))?.id).toBe('d4')

    expect(nextSession(plan, [{ sessionId: 'd4', completedAt: new Date(2026, 11, 5, 0, 20) }], at(2026, 12, 9))?.id).toBe('d5')
  })
})

describe('one-week moves', () => {
  it("uses this week's move and ignores other weeks", () => {
    const plan = { sessions, weekMoves: [{ weekOf: '2026-11-30', sessionId: 'd1', weekday: 2 as const }] }
    expect(weekdayThisWeek(plan, sessions[0], at(2026, 12, 1))).toBe(2)
    expect(weekdayThisWeek(plan, sessions[0], at(2026, 12, 8))).toBe(0)

    expect(nextSession(plan, [], at(2026, 11, 30))?.id).toBe('d2')
    expect(nextSession(plan, [], at(2026, 12, 2))?.id).toBe('d1')
  })

  it('reads stored moves defensively', () => {
    expect(parseWeekMoves([{ weekOf: '2026-11-30', sessionId: 'd1', weekday: 2 }, { weekOf: 1 }, null])).toHaveLength(1)
    expect(parseWeekMoves('nope')).toEqual([])
  })
})

describe('nextSession, rotation', () => {
  const plan = { scheduleMode: 'ROTATION' as const, sessions }

  it('starts at the first session', () => {
    expect(nextSession(plan, [], at(2026, 12, 1))?.id).toBe('d1')
  })

  it('follows the last completed session whatever the weekday, and wraps around', () => {
    const w = [
      { sessionId: 'd1', completedAt: at(2026, 11, 20) },
      { sessionId: 'd5', completedAt: at(2026, 11, 26) },
      { sessionId: 'd2', completedAt: null },
    ]
    expect(nextSession(plan, w, at(2026, 11, 28))?.id).toBe('d1')
    const w2 = [{ sessionId: 'd3', completedAt: at(2026, 11, 1) }]
    expect(nextSession(plan, w2, at(2026, 11, 28))?.id).toBe('d4')
  })
})

describe('assignWeekdays', () => {
  it('puts training days on the chosen weekdays in week order and rest days on the rest', () => {
    const map = assignWeekdays(sessions, [1, 5, 2, 6, 3], 5)
    expect(Object.fromEntries(map)).toEqual({ d1: 5, d2: 6, d3: 1, d4: 2, d5: 3, r1: 0, r2: 4 })
  })

  it('leaves extra sessions without a weekday', () => {
    const map = assignWeekdays(sessions, [0, 2], 0)
    expect(map.get('d3')).toBeNull()
    expect(map.get('r1')).toBe(1)
  })
})

describe('mobile copy', () => {
  it('apps/mobile/lib/schedule.ts is identical to this file', () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    expect(read('../../../mobile/lib/schedule.ts')).toBe(read('./schedule.ts'))
  })
})

describe('planWeek', () => {
  it('starts at week 1 and counts weeks from the first workout by the plan week start', () => {
    const first = new Date(2026, 10, 28, 11, 0)
    expect(planWeek([], 5, 8, new Date(2026, 11, 20))).toBe(1)
    expect(planWeek([first], 5, 8, new Date(2026, 10, 29, 20, 0))).toBe(1)
    expect(planWeek([first], 5, 8, new Date(2026, 11, 4, 23, 0))).toBe(1)
    expect(planWeek([first], 5, 8, new Date(2026, 11, 5, 6, 0))).toBe(2)
  })

  it('pauses on a week with no workouts, so a week off does not eat the program', () => {
    const weekly = Array.from({ length: 10 }, (_, i) => new Date(2026, 10, 28 + i * 7, 11))

    const withGap = [new Date(2026, 10, 28, 11), new Date(2026, 11, 5, 11), new Date(2026, 11, 19, 11)]
    expect(planWeek(withGap, 5, 8, new Date(2026, 11, 13))).toBe(3)
    expect(planWeek(withGap, 5, 8, new Date(2026, 11, 20))).toBe(3)
    expect(planWeek(weekly, 5, 8, new Date(2027, 2, 1))).toBe(8)

    expect(planWeek([new Date(2026, 11, 4, 23), new Date(2026, 11, 5, 8)], 5, 8, new Date(2026, 11, 13))).toBe(3)
  })
})

describe('changing the week start', () => {
  const done = [new Date(2026, 10, 22, 9), new Date(2026, 10, 28, 9)]
  const thursday = new Date(2026, 11, 3, 12)

  it('never sets the program week back', () => {
    expect(planWeek(done, 0, 8, thursday)).toBe(3)

    expect(planWeek(done, 5, 8, thursday)).toBe(2)
    const anchor = { carried: 2, from: '2026-11-30' }
    expect(planWeek(done, 5, 8, thursday, anchor)).toBe(3)

    expect(planWeek([...done, new Date(2026, 11, 3, 9)], 5, 8, new Date(2026, 11, 5, 9), anchor)).toBe(4)

    expect(planWeek([...done, new Date(2026, 11, 3, 9)], 5, 8, new Date(2026, 11, 14, 9), anchor)).toBe(4)
  })

  it('keeps a session done earlier in the old week done when the start moves later', () => {
    const plan = { sessions, weekStartsOn: 2, weekAnchor: { carried: 0, from: '2026-11-30' } }
    const workouts = [{ sessionId: 'd1', completedAt: new Date(2026, 10, 30, 9) }]
    const week = weekSlots(plan, new Date(2026, 11, 2), workouts)
    expect(week.find((s) => s.session.id === 'd1')?.doneAt).toBeDefined()

    expect(weekSlots({ ...plan, weekAnchor: null }, new Date(2026, 11, 2), workouts).find((s) => s.session.id === 'd1')?.doneAt).toBeUndefined()

    expect(weekSlots(plan, new Date(2026, 11, 9), workouts).find((s) => s.session.id === 'd1')?.doneAt).toBeUndefined()
  })

  it('keeps the program week when the start moves earlier mid-week', () => {
    const trained = [new Date(2026, 10, 19, 9), new Date(2026, 10, 29, 9)]
    const thursday = new Date(2026, 11, 3, 12)
    expect(planWeek(trained, 5, 8, thursday)).toBe(2)

    const anchor = { carried: 1, from: '2026-11-28', to: '2026-11-30' }
    expect(planWeek(trained, 0, 8, thursday, anchor)).toBe(2)

    expect(planWeek(trained, 0, 8, new Date(2026, 11, 7, 9), anchor)).toBe(3)

    const sunday = { carried: 1, from: '2026-11-28', to: '2026-11-23' }
    expect(planWeek(trained, 0, 8, new Date(2026, 10, 29, 12), sunday)).toBe(2)
    expect(planWeek(trained, 0, 8, new Date(2026, 10, 30, 9), sunday)).toBe(3)
  })

  it('counts the old week only in the new week the change fell in', () => {
    const plan = { sessions, weekStartsOn: 0, weekAnchor: { carried: 1, from: '2026-11-28', to: '2026-11-23' } }
    const workouts = [{ sessionId: 'd1', completedAt: new Date(2026, 10, 28, 9) }]
    expect(weekSlots(plan, new Date(2026, 10, 23), workouts).find((s) => s.session.id === 'd1')?.doneAt).toBeDefined()

    expect(weekSlots(plan, new Date(2026, 10, 30), workouts).find((s) => s.session.id === 'd1')?.doneAt).toBeUndefined()
  })

  it('reads the new week from the anchor', () => {
    expect(parseWeekAnchor({ carried: 1, from: '2026-11-28', to: '2026-11-30' })).toEqual({ carried: 1, from: '2026-11-28', to: '2026-11-30' })
    expect(parseWeekAnchor({ carried: 1, from: '2026-11-28', to: 'x' })).toEqual({ carried: 1, from: '2026-11-28' })
  })

  it('ignores a malformed anchor', () => {
    expect(planWeek(done, 0, 8, thursday, null)).toBe(3)
    expect(parseWeekAnchor({ carried: -1, from: '2026-11-30' })).toBeNull()
    expect(parseWeekAnchor({ carried: 1, from: 'Monday' })).toBeNull()
    expect(parseWeekAnchor('x')).toBeNull()
  })
})

describe('the week day by day', () => {
  const sampleWeek: ScheduleSession[] = [
    { id: 'push', dayIndex: 0, weekday: 5, kind: 'TRAINING' },
    { id: 'legs', dayIndex: 1, weekday: 6, kind: 'TRAINING' },
    { id: 'pull', dayIndex: 2, weekday: 0, kind: 'TRAINING' },
    { id: 'rest1', dayIndex: 3, weekday: 1, kind: 'REST' },
    { id: 'legs2', dayIndex: 4, weekday: 2, kind: 'TRAINING' },
    { id: 'back', dayIndex: 5, weekday: 3, kind: 'TRAINING' },
    { id: 'rest2', dayIndex: 6, weekday: 4, kind: 'REST' },
  ]
  const week = new Date(2026, 10, 28)
  const wed = at(2026, 12, 2)
  const plan = (weekMoves: WeekChange[] = []) => ({ weekStartsOn: 5, sessions: sampleWeek, weekMoves })
  const ids = (slots: { session: { id: string } }[]) => slots.map((s) => s.session.id)

  it('never counts days before the plan began as missed', () => {
    const started = { ...plan(), activatedAt: at(2026, 12, 1, 21) }
    const slots = weekSlots(started, week)
    expect(slots.map((s) => slotState(s, wed))).toEqual(['before', 'before', 'before', 'today', 'upcoming'])
    expect(missedSlots(started, [], wed)).toEqual([])
    expect(nextUp(started, [], wed)?.session.id).toBe('legs2')

    const early = [{ sessionId: 'push', startedAt: at(2026, 11, 28, 8), completedAt: at(2026, 11, 28, 9) }]
    expect(slotState(weekSlots(started, week, early)[0], wed)).toBe('done')
  })

  it('keeps skips when working out the next session on the server', () => {
    const changes = parseWeekChanges([{ weekOf: '2026-11-28', sessionId: 'legs2', skip: true }, { weekOf: '2026-11-28', sessionId: 'back', weekday: 4 }])
    expect(changes).toHaveLength(2)
    expect(nextUp({ ...plan(), weekMoves: changes }, [], wed)?.session.id).toBe('back')
  })

  it('keeps every session on its own calendar day across a daylight saving change', () => {
    for (const start of [new Date(2026, 9, 31), new Date(2026, 9, 24), new Date(2026, 2, 7)]) {
      const slots = weekSlots(plan(), start)
      const days = slots.map((s) => dateKey(s.date as Date))
      const expected = [0, 1, 2, 4, 5].map((n) => dateKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + n)))
      expect(days).toEqual(expected)
      expect(slots.every((s) => (s.date as Date).getHours() === 0)).toBe(true)
    }
  })

  it('lays the week out in day order, training only', () => {
    const slots = weekSlots(plan(), week)
    expect(ids(slots)).toEqual(['push', 'legs', 'pull', 'legs2', 'back'])
    expect(slots[3].date).toEqual(new Date(2026, 11, 2))
  })

  it('marks done, missed, today and upcoming', () => {
    const done = [
      { sessionId: 'push', startedAt: at(2026, 11, 28, 8), completedAt: at(2026, 11, 28, 9) },
      { sessionId: 'legs', startedAt: at(2026, 11, 29, 8), completedAt: at(2026, 11, 29, 9) },
    ]
    const slots = weekSlots(plan(), week, done)
    expect(slots.map((s) => slotState(s, wed))).toEqual(['done', 'done', 'missed', 'today', 'upcoming'])
    expect(nextUp(plan(), done, wed)?.session.id).toBe('legs2')
    expect(ids(missedSlots(plan(), done, wed))).toEqual(['pull'])
  })

  it('a skip is not missed, and doing it after all counts', () => {
    const skipped = plan([{ weekOf: '2026-11-28', sessionId: 'pull', skip: true, reason: 'Sick' }])
    const slots = weekSlots(skipped, week)
    expect(slotState(slots[2], wed)).toBe('skipped')
    expect(missedSlots(skipped, [], wed).map((s) => s.session.id)).not.toContain('pull')
    const didIt = weekSlots(skipped, week, [{ sessionId: 'pull', completedAt: at(2026, 12, 1, 19) }])
    expect(slotState(didIt[2], wed)).toBe('done')
  })

  it('a session carried into next week shows there as an extra, and here as moved on', () => {
    const carried = plan([{ weekOf: '2026-12-05', sessionId: 'back', weekday: 1, from: '2026-11-28' }])
    const thisWeek = weekSlots(carried, week)
    expect(thisWeek[4].carriedTo).toBe('2026-12-05')
    expect(slotState(thisWeek[4], at(2026, 12, 5))).toBe('carried')
    const nextWeek = weekSlots(carried, new Date(2026, 11, 5))
    expect(ids(nextWeek)).toEqual(['push', 'legs', 'pull', 'back', 'legs2', 'back'])
    expect(nextWeek[3]).toMatchObject({ carriedFrom: '2026-11-28', moved: true, date: new Date(2026, 11, 8) })

    const done = weekSlots(carried, new Date(2026, 11, 5), [{ sessionId: 'back', completedAt: at(2026, 12, 8, 18) }])
    expect(done[3].doneAt).toBeDefined()
    expect(done[5].doneAt).toBeUndefined()
  })

  it('a workout done twice in a week with one place counts once', () => {
    const twice = [
      { sessionId: 'push', completedAt: at(2026, 11, 28, 9) },
      { sessionId: 'push', completedAt: at(2026, 11, 30, 9) },
    ]
    const slots = weekSlots(plan(), week, twice)
    expect(slots.filter((s) => s.doneAt !== undefined)).toHaveLength(1)
  })

  it('catches a miss on the last day of last week for a couple of days', () => {
    expect(ids(missedSlots(plan(), [], at(2026, 12, 5), 2))).toEqual(['back'])
    expect(ids(missedSlots(plan(), [], at(2026, 12, 7), 2))).toEqual(['legs', 'push'])
  })

  it('a one-week move is honoured and noted', () => {
    const moved = plan([{ weekOf: '2026-11-28', sessionId: 'legs2', weekday: 4 }])
    const slots = weekSlots(moved, week)
    expect(ids(slots)).toEqual(['push', 'legs', 'pull', 'back', 'legs2'])
    expect(slots[4]).toMatchObject({ moved: true, date: new Date(2026, 11, 4) })
  })

  it('reads skips and moves apart from one stored list', () => {
    const raw = [
      { weekOf: '2026-11-28', sessionId: 'pull', skip: true, reason: 'Travel' },
      { weekOf: '2026-11-28', sessionId: 'legs2', weekday: 4 },
      { weekOf: '2026-12-05', sessionId: 'back', weekday: 1, from: '2026-11-28' },
      { weekOf: '2026-12-05', sessionId: 'back', weekday: 1, from: 'garbage' },
    ]
    expect(parseWeekSkips(raw)).toEqual([{ weekOf: '2026-11-28', sessionId: 'pull', skip: true, reason: 'Travel' }])
    expect(parseWeekMoves(raw)).toHaveLength(3)
    expect(parseWeekMoves(raw)[2].from).toBeUndefined()
  })
})

describe('travelling across time zones', () => {
  const sessions: ScheduleSession[] = [
    { id: 'back', dayIndex: 0, weekday: 4, kind: 'TRAINING' },
    { id: 'push', dayIndex: 1, weekday: 5, kind: 'TRAINING' },
  ]
  const plan = { weekStartsOn: 5, sessions }

  const friday = { sessionId: 'back', startedAt: '2026-12-04T21:00:00Z', completedAt: '2026-12-04T22:00:00Z', timeZone: 'Europe/London' }
  const inTokyo = wallClock(new Date('2026-12-05T03:00:00Z'), 'Asia/Tokyo')

  it('reads a clock in another zone', () => {
    const t = wallClock(new Date('2026-12-04T21:00:00Z'), 'Asia/Tokyo')
    expect([t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes()]).toEqual([2026, 12, 5, 6, 0])
    const midnight = wallClock(new Date('2026-12-04T15:00:00Z'), 'Asia/Tokyo')
    expect([midnight.getDate(), midnight.getHours()]).toEqual([5, 0])
  })

  it("keeps a workout on the day its own clock showed, wherever the phone is now", () => {
    expect(dateKey(new Date(workoutTime(friday)!))).toBe('2026-12-04')

    const last = weekSlots(plan, new Date(2026, 10, 28), [friday])
    expect(last.find((s) => s.session.id === 'back')?.doneAt).toBeDefined()
    expect(missedSlots(plan, [friday], inTokyo).map((s) => s.session.id)).toEqual([])
    const now = weekSlots(plan, startOfWeek(inTokyo, 5), [friday])
    expect(now.every((s) => s.doneAt === undefined)).toBe(true)
    expect(nextUp(plan, [friday], inTokyo)?.session.id).toBe('push')
  })

  it('counts program weeks by the clock where each workout was done', () => {
    const earlier = { ...friday, startedAt: '2026-11-27T21:00:00Z', completedAt: '2026-11-27T22:00:00Z' }
    const times = [earlier, friday].map((w) => workoutTime(w)!)
    expect(planWeek(times, 5, 8, inTokyo)).toBe(3)
  })

  it('falls back to the moment itself for an unknown zone', () => {
    const odd = { ...friday, timeZone: 'Not/AZone' }
    expect(workoutTime(odd)).toBe(new Date('2026-12-04T21:00:00Z').getTime())
  })
})
