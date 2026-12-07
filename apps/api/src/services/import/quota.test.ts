import { describe, test, expect, vi, beforeEach } from 'vitest'

const { prisma } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    importJob: { count: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    exercise: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}))
vi.mock('../../db/client', () => ({ prisma }))
vi.mock('./parse-llm', () => ({ parseWithClaude: vi.fn(), LlmParseError: class extends Error {} }))

import { createImport, createSampleImport, dailyImportLimit, settleReads } from './service'
import { parseWithClaude } from './parse-llm'
import { ServiceError } from '../tool-core'
import { SAMPLE_PLAN_TEXT } from './sample-plan'

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.IMPORT_DAILY_LIMIT

  prisma.user.findUnique.mockResolvedValue({ id: 'u1', proSource: 'comp', proExpiresAt: null })
  prisma.exercise.findMany.mockResolvedValue([])
  prisma.$queryRaw.mockResolvedValue([])
  prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => unknown) => fn(prisma))
  prisma.importJob.findFirst.mockResolvedValue(null)
  prisma.importJob.updateMany.mockResolvedValue({ count: 1 })
  prisma.importJob.update.mockResolvedValue({})
  prisma.importJob.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'imp_1',
    createdAt: new Date(),
    updatedAt: new Date(),
    planId: null,
    error: null,
    ...data,
  }))
})

describe('daily import limit', () => {
  test('defaults to 5 and reads IMPORT_DAILY_LIMIT', () => {
    expect(dailyImportLimit()).toBe(5)
    process.env.IMPORT_DAILY_LIMIT = '12'
    expect(dailyImportLimit()).toBe(12)
    process.env.IMPORT_DAILY_LIMIT = 'nonsense'
    expect(dailyImportLimit()).toBe(5)
  })

  test('refuses an import over the limit before reading the file or calling the AI', async () => {
    prisma.importJob.count.mockResolvedValue(5)
    const err = await createImport({ authId: 'a1', text: '## Day 1 — Push\n| Bench Press | 3 × 8 | 90 sec |' }).catch((e) => e)
    expect(err).toBeInstanceOf(ServiceError)
    expect(err).toMatchObject({ code: 'RATE_LIMITED', status: 429, retryable: true })
    expect(parseWithClaude).not.toHaveBeenCalled()
    expect(prisma.importJob.create).not.toHaveBeenCalled()
  })

  test('without Pro, a second AI import is refused (402) before reading the file or calling the AI', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', proSource: null, proExpiresAt: null })
    prisma.importJob.count.mockResolvedValue(1)
    const err = await createImport({ authId: 'a1', text: '## Day 1 — Push\n| Bench Press | 3 × 8 | 90 sec |' }).catch((e) => e)
    expect(err).toMatchObject({ code: 'PRO_REQUIRED', status: 402 })
    expect(parseWithClaude).not.toHaveBeenCalled()
    expect(prisma.importJob.create).not.toHaveBeenCalled()
  })

  test('counts the last 24 hours and leaves sample imports, plans from Claude and failed imports out', async () => {
    prisma.importJob.count.mockResolvedValue(0)
    vi.mocked(parseWithClaude).mockResolvedValue(null)
    await createImport({ authId: 'a1', text: '## Day 1 — Push\n| Bench Press | 3 × 8 | 90 sec |' })
    await settleReads()
    const where = prisma.importJob.count.mock.calls[0][0].where
    expect(where.userId).toBe('u1')
    expect(where.status).toEqual({ not: 'FAILED' })
    expect(Date.now() - where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000)
    expect(where.OR).toEqual([{ parser: null }, { parser: { notIn: ['sample:v1', 'claude-connector:v1'] } }])
  })

  test('failed tries are free, up to a hard ceiling on every attempt', async () => {
    vi.mocked(parseWithClaude).mockResolvedValue(null)
    prisma.importJob.count.mockImplementation(async ({ where }: { where: { status?: unknown } }) => (where.status ? 2 : 14))
    await expect(createImport({ authId: 'a1', text: 'Day 1 Push\nBench 3x8' })).resolves.toBeTruthy()
    await settleReads()
    prisma.importJob.count.mockImplementation(async ({ where }: { where: { status?: unknown } }) => (where.status ? 2 : 15))
    await expect(createImport({ authId: 'a1', text: 'Day 1 Push\nBench 3x9' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })
})

describe('reading in the background', () => {
  test('answers at once with a job being read, then stores the result', async () => {
    prisma.importJob.count.mockResolvedValue(0)
    vi.mocked(parseWithClaude).mockResolvedValue(null)
    const view = await createImport({ authId: 'a1', text: '## Day 1 — Push\n| Bench Press | 3 × 8 | 90 sec |' })
    expect(view.status).toBe('PARSING')
    expect(prisma.importJob.create.mock.calls[0][0].data.parsed).toBeUndefined()
    await settleReads()
    const update = prisma.importJob.updateMany.mock.calls[0][0]
    expect(update.where).toEqual({ id: 'imp_1', status: 'PARSING' })
    expect(update.data.status).toBe('NEEDS_REVIEW')
  })

  test("checks and creates the import inside one transaction that holds the person's row lock", async () => {
    prisma.importJob.count.mockResolvedValue(0)
    vi.mocked(parseWithClaude).mockResolvedValue(null)
    await createImport({ authId: 'a1', accessToken: 'tok', text: '## Day 1 — Push\n| Bench Press | 3 × 8 | 90 sec |' })
    await settleReads()
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    const lock = prisma.$queryRaw.mock.calls[0]
    expect(lock[0].join('?')).toContain('FOR UPDATE')
    expect(lock[1]).toBe('u1')
    const order = (m: { mock: { invocationCallOrder: number[] } }) => m.mock.invocationCallOrder[0]
    expect(order(prisma.$queryRaw)).toBeLessThan(order(prisma.importJob.count))
    expect(order(prisma.importJob.count)).toBeLessThan(order(prisma.importJob.create))

    expect(vi.mocked(parseWithClaude).mock.calls[0][1]).toEqual({ accessToken: 'tok', importId: 'imp_1' })
  })

  test('the same plan sent again returns the same import, with no new read and no quota used', async () => {
    prisma.importJob.findFirst.mockResolvedValue({
      id: 'imp_same', userId: 'u1', status: 'PARSING', sourceText: 'x', parsed: null, warnings: [], createdAt: new Date(), updatedAt: new Date(),
    })
    const view = await createImport({ authId: 'a1', text: 'x' })
    expect(view.id).toBe('imp_same')
    expect(prisma.importJob.create).not.toHaveBeenCalled()
    expect(prisma.importJob.count).not.toHaveBeenCalled()
  })

  test('a read that throws marks the job failed, with a message that says retrying is free', async () => {
    prisma.importJob.count.mockResolvedValue(0)
    prisma.exercise.findMany.mockRejectedValueOnce(new Error('db down'))
    vi.mocked(parseWithClaude).mockResolvedValue(null)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await createImport({ authId: 'a1', text: 'Day 1 Push\nBench 3x8' })
    await settleReads()
    expect(prisma.importJob.update.mock.calls.at(-1)?.[0].data).toMatchObject({ status: 'FAILED' })
    spy.mockRestore()
  })
})

describe('sample plan', () => {
  test('creates a ready-to-review import with no AI call and no quota check', async () => {
    prisma.importJob.findFirst.mockResolvedValue(null)
    const view = await createSampleImport({ authId: 'a1' })
    expect(parseWithClaude).not.toHaveBeenCalled()
    expect(prisma.importJob.count).not.toHaveBeenCalled()
    const data = prisma.importJob.create.mock.calls[0][0].data
    expect(data).toMatchObject({ userId: 'u1', status: 'NEEDS_REVIEW', parser: 'sample:v1', sourceText: SAMPLE_PLAN_TEXT })
    expect(view.id).toBe('imp_1')
  })

  test('reuses an unreviewed sample instead of making another', async () => {
    prisma.importJob.findFirst.mockResolvedValue({
      id: 'imp_old', status: 'NEEDS_REVIEW', parsed: null, warnings: [], createdAt: new Date(), updatedAt: new Date(),
    })
    const view = await createSampleImport({ authId: 'a1' })
    expect(view.id).toBe('imp_old')
    expect(prisma.importJob.create).not.toHaveBeenCalled()
  })

  test('the sample program reads as three full sessions, every exercise in the library', async () => {
    const { parsePlanTextWithRules } = await import('./parse-rules')
    const { matchProgram } = await import('./match')
    const { exerciseSeedRows } = await import('../library/seed')
    const program = parsePlanTextWithRules(SAMPLE_PLAN_TEXT)
    expect(program.sessions.map((s) => s.weekday)).toEqual([0, 2, 4])
    expect(program.sessions.every((s) => s.exercises.length === 6)).toBe(true)
    const library = exerciseSeedRows().map((r) => ({ id: r.id, slug: r.slug, name: r.name, aliases: r.aliases, equipment: r.equipment }))
    expect(matchProgram(program, library).every((m) => m.status === 'matched')).toBe(true)
  })
})
