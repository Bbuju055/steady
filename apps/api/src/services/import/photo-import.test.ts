import { describe, test, expect, vi, beforeEach } from 'vitest'

const { prisma } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    importJob: { count: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    importPhoto: { findMany: vi.fn(), deleteMany: vi.fn() },
    exercise: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}))
vi.mock('../../db/client', () => ({ prisma }))
vi.mock('./parse-llm', () => ({ parseWithClaude: vi.fn(), LlmParseError: class extends Error {} }))

import { createImport, expireUnreadPhotos, settleReads } from './service'
import { parseWithClaude, LlmParseError } from './parse-llm'
import { photosKey, type PlanPhoto } from './photos'
import { parsePlanTextWithRules } from './parse-rules'

const photos: PlanPhoto[] = [
  { mimeType: 'image/jpeg', data: Buffer.from('page one') },
  { mimeType: 'image/jpeg', data: Buffer.from('page two') },
]

const program = parsePlanTextWithRules('## Day 1 — Push\n| Bench Press | 3 × 8 | 90 sec |')

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.ANTHROPIC_API_KEY
  prisma.user.findUnique.mockResolvedValue({ id: 'u1', proSource: 'comp', proExpiresAt: null })
  prisma.exercise.findMany.mockResolvedValue([])
  prisma.$queryRaw.mockResolvedValue([])
  prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => unknown) => fn(prisma))
  prisma.importJob.count.mockResolvedValue(0)
  prisma.importJob.findFirst.mockResolvedValue(null)
  prisma.importJob.updateMany.mockResolvedValue({ count: 1 })
  prisma.importJob.update.mockResolvedValue({})
  prisma.importPhoto.deleteMany.mockResolvedValue({ count: 2 })
  prisma.importJob.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'imp_p',
    createdAt: new Date(),
    updatedAt: new Date(),
    planId: null,
    error: null,
    parsed: null,
    warnings: null,
    ...data,
  }))
})

describe('importing photos of a plan', () => {
  test('stores the photos with the import, in order, under a key instead of text', async () => {
    vi.mocked(parseWithClaude).mockResolvedValue({ program, parser: 'claude:test' } as never)
    const view = await createImport({ authId: 'a1', accessToken: 'tok', photos })
    await settleReads()

    const data = prisma.importJob.create.mock.calls[0][0].data
    expect(data.sourceText).toBe(photosKey(photos))
    expect(data.fileName).toBe('2 photos of your plan')
    expect(data.mimeType).toBe('image/jpeg')
    expect(data.photos.create.map((p: { position: number; data: Buffer }) => [p.position, p.data.toString()])).toEqual([
      [0, 'page one'],
      [1, 'page two'],
    ])
    expect(view).toMatchObject({ id: 'imp_p', status: 'PARSING' })
  })

  test('goes through the same Pro and daily-limit checks as a document', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', proSource: null, proExpiresAt: null })
    prisma.importJob.count.mockResolvedValue(1)
    await expect(createImport({ authId: 'a1', photos })).rejects.toMatchObject({ code: 'PRO_REQUIRED', status: 402 })
    expect(prisma.importJob.create).not.toHaveBeenCalled()
  })

  test('the parser gets the import id (it loads the photos itself), and the photos are deleted after the read', async () => {
    vi.mocked(parseWithClaude).mockResolvedValue({ program, parser: 'claude:test' } as never)
    await createImport({ authId: 'a1', accessToken: 'tok', photos })
    await settleReads()

    const [text, opts] = vi.mocked(parseWithClaude).mock.calls[0]
    expect(text).toBe(photosKey(photos))
    expect(opts).toMatchObject({ accessToken: 'tok', importId: 'imp_p', photos: undefined })
    expect(prisma.importPhoto.findMany).not.toHaveBeenCalled()
    expect(prisma.importJob.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'NEEDS_REVIEW', parser: 'claude:test' })
    expect(prisma.importPhoto.deleteMany).toHaveBeenCalledWith({ where: { importId: 'imp_p' } })
  })

  test('with a local API key, the stored photos are sent from here', async () => {
    process.env.ANTHROPIC_API_KEY = 'test'
    prisma.importPhoto.findMany.mockResolvedValue([
      { position: 0, data: Buffer.from('page one') },
      { position: 1, data: Buffer.from('page two') },
    ])
    vi.mocked(parseWithClaude).mockResolvedValue({ program, parser: 'claude:test' } as never)
    await createImport({ authId: 'a1', photos })
    await settleReads()
    const sent = vi.mocked(parseWithClaude).mock.calls[0][1]?.photos
    expect(sent?.map((p) => p.data.toString())).toEqual(['page one', 'page two'])
  })

  test('never falls back to the basic parser: a failed read fails the import and still deletes the photos', async () => {
    vi.mocked(parseWithClaude).mockRejectedValue(new (LlmParseError as unknown as new (m: string) => Error)('The parser is busy. Try again shortly.'))
    await createImport({ authId: 'a1', photos })
    await settleReads()
    const update = prisma.importJob.updateMany.mock.calls[0][0]
    expect(update.where).toEqual({ id: 'imp_p', status: 'PARSING' })
    expect(update.data.status).toBe('FAILED')
    expect(update.data.error).toContain('Your photos were not used up')
    expect(update.data.parser).toBeUndefined()
    expect(prisma.importPhoto.deleteMany).toHaveBeenCalledWith({ where: { importId: 'imp_p' } })
  })

  test('with no parser available, the import fails instead of reading the key as text', async () => {
    vi.mocked(parseWithClaude).mockResolvedValue(null)
    await createImport({ authId: 'a1', photos })
    await settleReads()
    expect(prisma.importJob.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'FAILED' })
    expect(prisma.importPhoto.deleteMany).toHaveBeenCalled()
  })

  test('photos left unread for an hour are deleted and their imports fail', async () => {
    const now = new Date('2026-12-07T21:05:00Z')
    prisma.importPhoto.findMany.mockResolvedValue([{ importId: 'imp_old' }])
    prisma.importPhoto.deleteMany.mockResolvedValue({ count: 3 })
    expect(await expireUnreadPhotos(now)).toBe(3)
    const cutoff = new Date('2026-12-07T20:05:00Z')
    expect(prisma.importPhoto.findMany.mock.calls[0][0].where).toEqual({ createdAt: { lt: cutoff } })
    const update = prisma.importJob.updateMany.mock.calls[0][0]
    expect(update.where).toEqual({ id: { in: ['imp_old'] }, status: 'PARSING' })
    expect(update.data.status).toBe('FAILED')
    expect(prisma.importPhoto.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff } } })
  })

  test('nothing to expire touches nothing', async () => {
    prisma.importPhoto.findMany.mockResolvedValue([])
    expect(await expireUnreadPhotos()).toBe(0)
    expect(prisma.importJob.updateMany).not.toHaveBeenCalled()
    expect(prisma.importPhoto.deleteMany).not.toHaveBeenCalled()
  })
})
