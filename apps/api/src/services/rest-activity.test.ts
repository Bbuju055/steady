import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApnsError, cancelRestEnd, endPayload, type EndStore, restActivityInput, restoreRestEnds, scheduleRestEnd, setSender, setStore } from './rest-activity'

/** In-memory stand-in for the database table. */
function memoryStore() {
  const rows = new Map<string, { userKey: string; token: string; fireAt: Date; rest: { startedAt: number; endsAt: number; next: string } }>()
  const store: EndStore = {
    save: async (userKey, token, fireAt, rest) => void rows.set(userKey, { userKey, token, fireAt, rest }),
    remove: async (userKey) => void rows.delete(userKey),
    all: async () => [...rows.values()],
  }
  return { rows, store }
}

const input = { token: 'a1'.repeat(32), endsInMs: 90_000, startedAt: 1_764_436_710_000, endsAt: 1_764_436_800_000, next: 'Dumbbell RDL · Set 3 of 3' }

beforeEach(() => {
  setStore(memoryStore().store)
})

afterEach(() => {
  setSender(null)
  setStore(null)
  vi.useRealTimers()
})

describe('rest Live Activity end push', () => {
  it('encodes dates the way Swift decodes them (seconds since 2001)', () => {
    const p = endPayload(input, 1_764_436_800_000)
    expect(p.aps.event).toBe('end')
    expect(p.aps['content-state'].endsAt).toBe(1_764_436_800 - 978_307_200)
    expect(p.aps['content-state'].next).toBe(input.next)
    expect(p.aps['dismissal-date']).toBe(1_764_436_800)
  })

  it('sends the end at 0, and a new rest replaces the old one', async () => {
    vi.useFakeTimers()
    const sent: string[] = []
    setSender(async (token) => void sent.push(token))
    scheduleRestEnd('u1', input)
    vi.advanceTimersByTime(60_000)
    scheduleRestEnd('u1', { ...input, token: 'b2'.repeat(32), endsInMs: 15_000 })
    vi.advanceTimersByTime(15_000)
    await Promise.resolve()
    expect(sent).toEqual(['b2'.repeat(32)])
    vi.advanceTimersByTime(60_000)
    expect(sent).toHaveLength(1)
  })

  it('sends nothing when rest is skipped', () => {
    vi.useFakeTimers()
    const sent: string[] = []
    setSender(async (token) => void sent.push(token))
    scheduleRestEnd('u2', input)
    expect(cancelRestEnd('u2')).toEqual({ cancelled: true })
    vi.advanceTimersByTime(120_000)
    expect(sent).toEqual([])
  })

  it('keeps the pending end so a redeploy mid-rest still sends it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(input.startedAt)
    const mem = memoryStore()
    setStore(mem.store)
    setSender(async () => undefined)
    scheduleRestEnd('u4', input)
    await Promise.resolve()
    expect(mem.rows.get('u4')?.fireAt.getTime()).toBe(input.startedAt + 90_000)

    cancelRestEnd('u4', { keepStored: true })
    const sent: string[] = []
    setSender(async (token) => void sent.push(token))
    expect(await restoreRestEnds(input.startedAt + 30_000)).toEqual({ restored: 1 })
    vi.advanceTimersByTime(90_000)
    await Promise.resolve()
    expect(sent).toEqual([input.token])
    expect(mem.rows.size).toBe(0)
  })

  it('drops a stored end long past 0:00 and clears a skipped one', async () => {
    const mem = memoryStore()
    setStore(mem.store)
    setSender(async () => undefined)
    await mem.store.save('old', input.token, new Date(input.endsAt), input)
    expect(await restoreRestEnds(input.endsAt + 60 * 60 * 1000)).toEqual({ restored: 0 })
    expect(mem.rows.size).toBe(0)
    scheduleRestEnd('u5', input)
    await Promise.resolve()
    cancelRestEnd('u5')
    await Promise.resolve()
    expect(mem.rows.size).toBe(0)
  })

  it('tries once more when Apple is busy, not when the token is bad', async () => {
    vi.useFakeTimers()
    let calls = 0
    setSender(async () => {
      calls++
      if (calls === 1) throw new ApnsError(503, 'ServiceUnavailable')
    })
    scheduleRestEnd('u6', { ...input, endsInMs: 0 })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(calls).toBe(2)
    calls = 0
    setSender(async () => {
      calls++
      throw new ApnsError(410, 'Unregistered')
    })
    scheduleRestEnd('u6', { ...input, endsInMs: 0 })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(calls).toBe(1)
  })

  it('schedules nothing without an APNs key', () => {
    expect(scheduleRestEnd('u3', input)).toEqual({ scheduled: false })
  })

  it('rejects a token that is not hex', () => {
    expect(restActivityInput.safeParse({ ...input, token: 'ExponentPushToken[abc]' }).success).toBe(false)
  })
})
