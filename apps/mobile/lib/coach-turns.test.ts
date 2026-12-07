import { describe, expect, it } from 'vitest'
import type { CoachMessage } from './coach'
import { coachTurns } from './coach-turns'

const watch = { summary: 'Steady will watch Hip Thrust.', exerciseIds: ['ex_hip_thrust'] }
const proposal = { summary: 'Start the week on Saturday.', edits: [{ type: 'schedule.set' }] }

describe('coachTurns', () => {
  it('tells the coach a watch change was applied', () => {
    const turns = coachTurns([
      { id: '1', role: 'user', content: 'Stop watching goblet squat' },
      { id: '2', role: 'assistant', content: 'Here you go.', watch, status: 'applied' },
      { id: '3', role: 'user', content: 'Thanks' },
    ] as CoachMessage[])
    expect(turns[1].content).toContain('Here you go.')
    expect(turns[1].content).toContain('watched lifts: Steady will watch Hip Thrust.')
    expect(turns[1].content).toContain('tapped Apply')
    expect(turns[2]).toEqual({ role: 'user', content: 'Thanks' })
  })

  it('says when a plan change was declined or not answered', () => {
    const declined = coachTurns([
      { id: '1', role: 'user', content: 'a' },
      { id: '2', role: 'assistant', content: 'b', proposal, status: 'declined' },
    ] as CoachMessage[])
    expect(declined[1].content).toContain('Not now')
    const open = coachTurns([
      { id: '1', role: 'user', content: 'a' },
      { id: '2', role: 'assistant', content: 'b', proposal },
    ] as CoachMessage[])
    expect(open[1].content).toContain('has not answered')
  })

  it('leaves plain replies alone and starts with the person', () => {
    const turns = coachTurns([
      { id: '0', role: 'assistant', content: 'orphan' },
      { id: '1', role: 'user', content: 'a' },
      { id: '2', role: 'assistant', content: 'b' },
    ] as CoachMessage[])
    expect(turns).toEqual([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }])
  })
})
