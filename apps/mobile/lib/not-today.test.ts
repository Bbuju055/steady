import { describe, expect, it } from 'vitest'
import { catchUpOption, focusGroups, moveOption, notTodayOptions, shortName, skipOption } from './not-today'
import { applyPlanEdits } from './plan-edits'
import { thisWeekSlots, weekSlots, type WeekChange } from './schedule'

// The sample week: starts Saturday. Push Sat, Legs Sun, Pull Mon, rest Tue, Legs 2 Wed, Back Thu, rest Fri.
const ex = (groups: string[], sets = 3) => ({ sets, exercise: { muscleGroups: groups } })
const sessions = [
  { id: 'push', name: 'Push', dayIndex: 0, weekday: 5, kind: 'TRAINING', exercises: [ex(['chest']), ex(['shoulders']), ex(['triceps'])] },
  { id: 'legs', name: 'Legs — Heavy Compounds (Machine Focus)', dayIndex: 1, weekday: 6, kind: 'TRAINING', exercises: [ex(['quads']), ex(['hamstrings']), ex(['calves'])] },
  { id: 'pull', name: 'Pull', dayIndex: 2, weekday: 0, kind: 'TRAINING', exercises: [ex(['lats']), ex(['upper back']), ex(['biceps'])] },
  { id: 'rest1', name: 'Rest & recovery', dayIndex: 3, weekday: 1, kind: 'REST', exercises: [] },
  { id: 'legs2', name: 'Legs — Unilateral & Accessory', dayIndex: 4, weekday: 2, kind: 'TRAINING', exercises: [ex(['quads']), ex(['glutes']), ex(['abs'])] },
  { id: 'back', name: 'Back, Shoulders & Core', dayIndex: 5, weekday: 3, kind: 'TRAINING', exercises: [ex(['lats']), ex(['shoulders']), ex(['abs'])] },
  { id: 'rest2', name: 'Rest & recovery', dayIndex: 6, weekday: 4, kind: 'REST', exercises: [] },
]
const plan = (weekMoves: WeekChange[] = []) => ({ weekStartsOn: 5, sessions, weekMoves })
const at = (m: number, d: number, h = 9) => new Date(2026, m - 1, d, h)
const wed = at(12, 2)
const slotOf = (p: ReturnType<typeof plan>, id: string, now = wed) => thisWeekSlots(p, [], now).find((s) => s.session.id === id)!

function apply(p: ReturnType<typeof plan>, edits: ReturnType<typeof notTodayOptions>[number]['edits']) {
  const editable = { name: 'Plan', ...p, sessions: p.sessions.map((s) => ({ ...s, exercises: [] })) }
  const r = applyPlanEdits(editable as never, edits, { makeId: () => 'x', exerciseFields: () => ({}) })
  if (!r.ok) throw new Error(r.error)
  return plan((r.plan as { weekMoves: WeekChange[] }).weekMoves)
}
const days = (p: ReturnType<typeof plan>, start = new Date(2026, 10, 28)) =>
  weekSlots(p, start).filter((s) => !s.skip && !s.carriedTo).map((s) => `${s.session.id}@${s.date?.getDate()}`)

describe('Not today, on the sample week', () => {
  it('Wednesday’s Legs to tomorrow: Back slides to Friday, the rest day, never a silent swap', () => {
    const [first] = notTodayOptions(plan(), [], slotOf(plan(), 'legs2'), wed)
    expect(first.label).toBe('Do it tomorrow')
    expect(first.detail).toBe('Back, Shoulders & Core slides to Friday, your rest day.')
    expect(first.changes.map((c) => [c.sessionId, c.to.getDate()])).toEqual([['legs2', 3], ['back', 4]])
    expect(first.done).toBe('Legs is tomorrow, Back, Shoulders & Core is Friday.')
    const after = apply(plan(), first.edits)
    expect(days(after)).toEqual(['push@28', 'legs@29', 'pull@30', 'legs2@3', 'back@4'])

    expect(days(apply(after, first.undo))).toEqual(days(plan()))
  })

  it('also offers the swap, and the straight move to the rest day, and the skip', () => {
    const labels = notTodayOptions(plan(), [], slotOf(plan(), 'legs2'), wed).map((o) => o.label)
    expect(labels).toEqual(['Do it tomorrow', 'Move to Friday', 'Swap with Back, Shoulders & Core', 'Skip it this week'])
  })

  it('warns about five training days in a row', () => {
    const [first] = notTodayOptions(plan(), [], slotOf(plan(), 'legs2'), wed)
    expect(first.warnings).toContain('That makes 5 training days in a row, Thu to Mon. Fine for most people, worth knowing.')
  })

  it('warns about the same big muscles two days running', () => {
    const [first] = notTodayOptions(plan(), [], slotOf(plan(), 'legs2'), wed)

    expect(first.warnings.filter((w) => w.includes('two days running'))).toEqual([])

    const mon = at(11, 30)
    const legsToTue = moveOption({ plan: plan(), workouts: [], now: mon, busy: undefined }, slotOf(plan(), 'legs', mon), at(12, 1, 0))!
    expect(legsToTue.warnings).toContain('Legs two days running: Legs Tuesday, Legs Wednesday.')
  })

  it('skips days the calendar says are packed, and says when a day looks open', () => {
    const busy = { '2026-12-03': 7, '2026-12-04': 1 }
    const [first] = notTodayOptions(plan(), [], slotOf(plan(), 'legs2'), wed, busy)
    expect(first.label).toBe('Do it Friday')
    expect(first.note).toBe('Your calendar looks open.')
  })

  it('carries into next week when the week runs out, and back into the right week on Undo', () => {
    const thu = at(12, 3)
    const [first] = notTodayOptions(plan(), [], slotOf(plan(), 'back', thu), thu)
    expect(first.label).toBe('Do it tomorrow')
    expect(first.detail).toBe('Nothing else moves.')

    const moved = apply(plan(), first.edits)
    const fri = at(12, 4)
    const [again] = notTodayOptions(moved, [], slotOf(moved, 'back', fri), fri)
    expect(again.label).toBe('Do it tomorrow')
    expect(again.detail).toBe('Push slides to Tuesday, your rest day.')
    const carried = apply(moved, again.edits)
    expect(days(carried, new Date(2026, 11, 5))).toEqual(['back@5', 'legs@6', 'pull@7', 'push@8', 'legs2@9', 'back@10'])

    expect(weekSlots(carried, new Date(2026, 10, 28)).find((s) => s.session.id === 'back')?.carriedTo).toBe('2026-12-05')
    expect(days(apply(carried, again.undo))).toEqual(days(moved))
  })

  it('never offers a day that has gone by', () => {
    expect(moveOption({ plan: plan(), workouts: [], now: wed, busy: undefined }, slotOf(plan(), 'legs2'), at(11, 30, 0))).toBeNull()
  })

  it('skip records the reason and the session is back next week', () => {
    const opt = skipOption({ plan: plan(), workouts: [], now: wed, busy: undefined }, slotOf(plan(), 'legs2'), ' Sick ')
    const after = apply(plan(), opt.edits)
    const slot = weekSlots(after, new Date(2026, 10, 28)).find((s) => s.session.id === 'legs2')!
    expect(slot.skip?.reason).toBe('Sick')
    expect(weekSlots(after, new Date(2026, 11, 5)).find((s) => s.session.id === 'legs2')?.skip).toBeUndefined()
  })

  it('a missed day: fits it into an open rest day, today first', () => {
    const tue = at(12, 1)
    const pull = weekSlots(plan(), new Date(2026, 10, 28)).find((s) => s.session.id === 'pull')!
    const fix = catchUpOption(plan(), [], pull, tue, { '2026-12-01': 1 })!
    expect(fix.label).toBe('Do it today')

    const thu = at(12, 3)
    const legs2 = weekSlots(plan(), new Date(2026, 10, 28)).find((s) => s.session.id === 'legs2')!
    expect(catchUpOption(plan(), [{ sessionId: 'back', completedAt: at(12, 3, 7) }], legs2, thu)?.label).toBe('Do it tomorrow')
  })
})

describe('names and muscles', () => {
  it('shortens names for one-line sentences', () => {
    expect(shortName('Legs — Unilateral & Accessory')).toBe('Legs')
    expect(shortName('Back, Shoulders & Core')).toBe('Back, Shoulders & Core')
    expect(shortName('Day 2: Pull (Heavy)')).toBe('Pull')
  })

  it('finds the big groups a session leans on', () => {
    expect([...focusGroups(sessions[1])]).toEqual(['legs'])
    expect([...focusGroups(sessions[0])]).toEqual(['chest'])
  })
})

describe('the missed-day card’s one fix', () => {
  it('prefers a free day that raises no flag over an earlier one that does', () => {
    const p = plan([{ weekOf: '2026-11-28', sessionId: 'back', skip: true }])
    const tue = at(12, 1)
    const fix = catchUpOption(p, [], slotOf(p, 'legs', tue), tue)
    expect(fix!.warnings).toEqual([])
    expect(fix!.label).not.toBe('Do it today')
  })

  it('keeps the warning when every free day raises one, so the card can say so', () => {
    const moved = plan([{ weekOf: '2026-11-28', sessionId: 'legs2', weekday: 3 }, { weekOf: '2026-11-28', sessionId: 'back', weekday: 4 }])
    const fix = catchUpOption(moved, [], slotOf(moved, 'legs', wed), wed)
    expect(fix!.label).toBe('Do it today')
    expect(fix!.warnings).toContain('Legs two days running: Legs Wednesday, Legs Thursday.')
  })
})
