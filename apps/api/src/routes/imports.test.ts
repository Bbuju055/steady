import { describe, test, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client', () => ({ prisma: {} }))
vi.mock('../services/import/service', () => ({
  createImport: vi.fn(),
  createSampleImport: vi.fn(),
  getImport: vi.fn(),
  listImports: vi.fn(),
  updateImport: vi.fn(),
  approveImport: vi.fn(),
  dismissImport: vi.fn(),
  searchExercises: vi.fn(),
  updateCustomExercise: vi.fn(),
}))

import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { createImportRoutes, createExerciseRoutes, MAX_UPLOAD_BYTES } from './imports'
import * as service from '../services/import/service'
import { ServiceError } from '../services/tool-core'
import sharp from 'sharp'

const fakeAuth: MiddlewareHandler = async (c, next) => {
  c.set('authId', 'auth_1')
  await next()
}

function app() {
  const a = new Hono()
  a.route('/imports', createImportRoutes(fakeAuth))
  a.route('/exercises', createExerciseRoutes(fakeAuth))
  return a
}

beforeEach(() => vi.clearAllMocks())

describe('POST /imports', () => {
  test('accepts a multipart file and forwards the bearer token', async () => {
    vi.mocked(service.createImport).mockResolvedValue({ id: 'imp_1', status: 'NEEDS_REVIEW' } as never)
    const form = new FormData()
    form.set('file', new File(['## Day 1 — Push\nMonday'], 'plan.txt', { type: 'text/plain' }))
    const res = await app().request('/imports', { method: 'POST', body: form, headers: { Authorization: 'Bearer tok' } })
    expect(res.status).toBe(201)
    const call = vi.mocked(service.createImport).mock.calls[0][0]
    expect(call).toMatchObject({ authId: 'auth_1', accessToken: 'tok', file: { fileName: 'plan.txt', mimeType: 'text/plain' } })
    expect(call.file?.buffer.toString()).toContain('Day 1')
  })

  test('accepts pasted text', async () => {
    vi.mocked(service.createImport).mockResolvedValue({ id: 'imp_2' } as never)
    const res = await app().request('/imports', {
      method: 'POST',
      body: JSON.stringify({ text: 'Day 1' }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(201)
    expect(vi.mocked(service.createImport).mock.calls[0][0]).toMatchObject({ text: 'Day 1' })
  })

  test('rejects oversized and empty uploads', async () => {
    const big = new FormData()
    big.set('file', new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], 'big.pdf', { type: 'application/pdf' }))
    expect((await app().request('/imports', { method: 'POST', body: big })).status).toBe(400)
    expect((await app().request('/imports', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })).status).toBe(400)
    expect(service.createImport).not.toHaveBeenCalled()
  })

  test('accepts photos of a plan, in order, and stores them re-encoded', async () => {
    vi.mocked(service.createImport).mockResolvedValue({ id: 'imp_3', status: 'PARSING' } as never)
    const page = (width: number) => sharp({ create: { width, height: 400, channels: 3, background: '#fff' } }).png().toBuffer()
    const form = new FormData()
    form.append('photos', new File([await page(300)], 'IMG_0001.png', { type: 'image/png' }))
    form.append('photos', new File([await page(500)], 'IMG_0002.png', { type: 'image/png' }))
    const res = await app().request('/imports', { method: 'POST', body: form, headers: { Authorization: 'Bearer tok' } })
    expect(res.status).toBe(201)
    const call = vi.mocked(service.createImport).mock.calls[0][0]
    expect(call.accessToken).toBe('tok')
    expect(call.file).toBeUndefined()
    const sizes = await Promise.all(call.photos!.map(async (p) => [p.mimeType, (await sharp(p.data).metadata()).width]))
    expect(sizes).toEqual([
      ['image/jpeg', 300],
      ['image/jpeg', 500],
    ])
  })

  test('refuses photos that are not images, and too many photos', async () => {
    const notImage = new FormData()
    notImage.append('photos', new File(['hello'], 'plan.jpg', { type: 'image/jpeg' }))
    const res = await app().request('/imports', { method: 'POST', body: notImage })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } })

    const tiny = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).jpeg().toBuffer()
    const many = new FormData()
    for (let i = 0; i < 9; i++) many.append('photos', new File([tiny], `p${i}.jpg`, { type: 'image/jpeg' }))
    expect((await app().request('/imports', { method: 'POST', body: many })).status).toBe(400)
    expect(service.createImport).not.toHaveBeenCalled()
  })

  test('refuses a body over the limit while it streams in (no Content-Length needed)', async () => {
    const json = await app().request('/imports', {
      method: 'POST',
      body: JSON.stringify({ text: 'x'.repeat(1024 * 1024 + 10) }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(json.status).toBe(413)
    const big = new FormData()
    big.append('photos', new File([new Uint8Array(41 * 1024 * 1024)], 'huge.jpg', { type: 'image/jpeg' }))
    expect((await app().request('/imports', { method: 'POST', body: big })).status).toBe(413)
    expect(service.createImport).not.toHaveBeenCalled()
  })

  test('maps service errors to structured responses', async () => {
    vi.mocked(service.createImport).mockRejectedValue(new ServiceError('VALIDATION_FAILED', 'That file has no readable text.', 400))
    const res = await app().request('/imports', {
      method: 'POST',
      body: JSON.stringify({ text: 'x' }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED', message: 'That file has no readable text.' } })
  })
})

describe('review and approve', () => {
  test('PATCH validates match overrides', async () => {
    vi.mocked(service.updateImport).mockResolvedValue({ id: 'imp_1' } as never)
    const ok = await app().request('/imports/imp_1', {
      method: 'PATCH',
      body: JSON.stringify({ matches: { s0e0: { exerciseId: 'ex_1' } } }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(ok.status).toBe(200)
    const bad = await app().request('/imports/imp_1', {
      method: 'PATCH',
      body: JSON.stringify({ planId: 'other' }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(bad.status).toBe(400)
  })

  test('approve passes the start date and returns 201', async () => {
    vi.mocked(service.approveImport).mockResolvedValue({ planId: 'plan_1', alreadyApproved: false })
    const res = await app().request('/imports/imp_1/approve', {
      method: 'POST',
      body: JSON.stringify({ startsOn: '2026-11-30' }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(201)
    expect(vi.mocked(service.approveImport).mock.calls[0][0].startsOn?.toISOString()).toBe('2026-11-30T00:00:00.000Z')
  })

  test('approve can save the plan without making it current', async () => {
    vi.mocked(service.approveImport).mockResolvedValue({ planId: 'plan_1', alreadyApproved: false })
    const res = await app().request('/imports/imp_1/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activate: false }),
    })
    expect(res.status).toBe(201)
    expect(vi.mocked(service.approveImport).mock.calls[0][0].activate).toBe(false)
  })

  test('dismiss and restore go to the service', async () => {
    vi.mocked(service.dismissImport).mockResolvedValue({ status: 'FAILED' })
    expect((await app().request('/imports/imp_1/dismiss', { method: 'POST' })).status).toBe(200)
    expect(vi.mocked(service.dismissImport).mock.calls[0][0]).toEqual({ authId: 'auth_1', importId: 'imp_1' })
    vi.mocked(service.dismissImport).mockResolvedValue({ status: 'NEEDS_REVIEW' })
    expect((await app().request('/imports/imp_1/restore', { method: 'POST' })).status).toBe(200)
    expect(vi.mocked(service.dismissImport).mock.calls[1][0]).toEqual({ authId: 'auth_1', importId: 'imp_1', restore: true })
  })

  test('a second approve is idempotent', async () => {
    vi.mocked(service.approveImport).mockResolvedValue({ planId: 'plan_1', alreadyApproved: true })
    const res = await app().request('/imports/imp_1/approve', { method: 'POST' })
    expect(res.status).toBe(200)
  })

  test('not found stays 404', async () => {
    vi.mocked(service.getImport).mockRejectedValue(new ServiceError('NOT_FOUND', 'Import not found.', 404))
    expect((await app().request('/imports/nope')).status).toBe(404)
  })
})

test('GET /exercises searches with the query', async () => {
  vi.mocked(service.searchExercises).mockResolvedValue([])
  await app().request('/exercises?q=row&limit=5')
  expect(service.searchExercises).toHaveBeenCalledWith({ authId: 'auth_1', q: 'row', limit: 5 })
})

describe('PATCH /exercises/:id', () => {
  const patch = (body: unknown) =>
    app().request('/exercises/ex_1', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  test('edits your own exercise', async () => {
    vi.mocked(service.updateCustomExercise).mockResolvedValue({ id: 'ex_1' } as never)
    const res = await patch({ name: 'Zercher Squat', focusCues: ['Brace first'] })
    expect(res.status).toBe(200)
    expect(service.updateCustomExercise).toHaveBeenCalledWith({ authId: 'auth_1', id: 'ex_1', name: 'Zercher Squat', focusCues: ['Brace first'] })
  })

  test('rejects unknown fields', async () => {
    expect((await patch({ muscleGroups: ['quads'] })).status).toBe(400)
  })

  test('a shared exercise stays 404', async () => {
    vi.mocked(service.updateCustomExercise).mockRejectedValue(new ServiceError('NOT_FOUND', 'Only your own exercises can be edited.', 404))
    expect((await patch({ name: 'Mine now' })).status).toBe(404)
  })
})

describe('import limits and the sample plan', () => {
  test('a quota refusal comes back as 429 with a structured error', async () => {
    vi.mocked(service.createImport).mockRejectedValue(
      new ServiceError('RATE_LIMITED', "You've imported 5 plans today. Try again tomorrow.", 429, { limit: 5 }, true)
    )
    const res = await app().request('/imports', { method: 'POST', body: JSON.stringify({ text: 'Day 1' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ error: { code: 'RATE_LIMITED', retryable: true } })
  })

  test('POST /imports/sample creates the sample for the signed-in user', async () => {
    vi.mocked(service.createSampleImport).mockResolvedValue({ id: 'imp_s' } as never)
    const res = await app().request('/imports/sample', { method: 'POST' })
    expect(res.status).toBe(201)
    expect(vi.mocked(service.createSampleImport).mock.calls[0][0]).toEqual({ authId: 'auth_1' })
  })
})
