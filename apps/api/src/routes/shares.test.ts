import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../services/plan-share', () => ({
  getSharedPlan: vi.fn(),
  copySharedPlan: vi.fn(),
}))

import { copySharedPlan, getSharedPlan } from '../services/plan-share'
import { ServiceError } from '../services/tool-core'
import { createShareRoutes, sharePage, shareUrl } from './shares'

const plan = {
  name: '<script>alert(1)</script> PPL',
  goal: null,
  weeksTotal: 8,
  daysPerWeek: 3,
  scheduleMode: 'FIXED',
  sessions: [{ name: 'Pull', kind: 'TRAINING', weekday: 5, subtitle: null, estimatedMinutes: 60, exercises: [{ name: 'Row', sets: 3, repsMin: 8, repsMax: 10, perSide: false, amrap: false, restSeconds: 90, section: null, supersetGroup: null }] }],
}

function app(signedIn: boolean) {
  const a = new Hono()
  a.route('/api/v1/shares', createShareRoutes(async (c, next) => (signedIn ? next() : c.json({ error: 'Unauthorized' }, 401))))
  a.get('/p/:token', sharePage)
  a.get('/u', (c) => c.text(shareUrl(c, 'abc')))
  return a
}

describe('share routes', () => {
  it('serves the plan page with every value escaped', async () => {
    vi.mocked(getSharedPlan).mockResolvedValue(plan as never)
    const res = await app(false).request('/p/tok')
    const html = await res.text()
    expect(res.status).toBe(200)
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('Saturday')
    expect(html).toContain('3 × 8–10')
    expect(html).toContain('steady://share/tok')
  })

  it('shows a plain page for a stopped link', async () => {
    vi.mocked(getSharedPlan).mockRejectedValue(new ServiceError('NOT_FOUND', 'This link has expired or was turned off.', 404))
    const res = await app(false).request('/p/tok')
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('expired or was turned off')
  })

  it('lets anyone read the JSON but only a signed-in person copy', async () => {
    vi.mocked(getSharedPlan).mockResolvedValue(plan as never)
    expect((await app(false).request('/api/v1/shares/tok')).status).toBe(200)
    expect((await app(false).request('/api/v1/shares/tok/copy', { method: 'POST' })).status).toBe(401)
    vi.mocked(copySharedPlan).mockResolvedValue({ planId: 'p-new', skipped: 0 })
    expect((await app(true).request('/api/v1/shares/tok/copy', { method: 'POST' })).status).toBe(201)
  })

  it('builds the public link from what the proxy forwarded', async () => {
    const res = await app(false).request('http://internal:8080/u', { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'steady.example.app' } })
    expect(await res.text()).toBe('https://steady.example.app/p/abc')
  })
})
