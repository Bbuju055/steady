import { Prisma, type Exercise } from '@prisma/client'
import { prisma } from '../../db/client'
import { ServiceError } from '../tool-core'
import { extractPlanText, ExtractError } from './extract'
import { parsePlanTextWithRules } from './parse-rules'
import { SAMPLE_PLAN_FILE_NAME, SAMPLE_PLAN_TEXT } from './sample-plan'
import { parseWithClaude, LlmParseError } from './parse-llm'
import { photosKey, type PlanPhoto } from './photos'
import { PHOTOS_PREFIX } from './prompt'
import { matchProgram, normalizeName, type MatchableExercise, type RowMatch } from './match'
import { parsedProgramSchema, type ParsedProgram } from './schema'
import { assertCanImport } from '../billing'
import { blockingIssues, collectWarnings, summarize, type ImportDraft, type ImportWarning } from './review'

const MAX_TEXT_CHARS = 200_000

const SAMPLE_PARSER = 'sample:v1'
/** Plans Claude sends through the connector: already structured, so no AI call on our side. */
export const CONNECTOR_PARSER = 'claude-connector:v1'

/** Imports one person can start in a rolling 24 hours. Each one can cost an AI call. */
export function dailyImportLimit() {
  const n = Number(process.env.IMPORT_DAILY_LIMIT ?? '5')
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 5
}

/** Every import started in 24 hours, failed ones too, may not pass this many times the limit. */
const HARD_CEILING_FACTOR = 3

async function assertImportQuota(userId: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const limit = dailyImportLimit()
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  // The sample plan and plans sent by Claude cost no AI call, so they don't count. An import
  // that failed doesn't count against the person either: trying again is free. A hard ceiling
  // on every attempt, failed or not, still keeps the AI cost bounded.
  const aiOnly = { OR: [{ parser: null }, { parser: { notIn: [SAMPLE_PARSER, CONNECTOR_PARSER] } }] }
  const [used, attempts] = await Promise.all([
    db.importJob.count({ where: { userId, createdAt: { gte: since }, status: { not: 'FAILED' }, ...aiOnly } }),
    db.importJob.count({ where: { userId, createdAt: { gte: since }, ...aiOnly } }),
  ])
  if (used >= limit || attempts >= limit * HARD_CEILING_FACTOR) {
    throw new ServiceError(
      'RATE_LIMITED',
      `You've imported ${limit} plans today. Try again tomorrow.`,
      429,
      { limit, windowHours: 24 },
      true
    )
  }
}

export interface ImportView {
  id: string
  status: string
  fileName: string | null
  parser: string | null
  createdAt: Date
  planId: string | null
  error: string | null
  draft: ImportDraft | null
  summary: ReturnType<typeof summarize> | null
  warnings: ImportWarning[]
  blockingIssues: string[]
}

async function requireUser(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user
}

async function libraryFor(userId: string): Promise<MatchableExercise[]> {
  const rows = await prisma.exercise.findMany({
    where: { OR: [{ createdByUserId: null }, { createdByUserId: userId }] },
    select: { id: true, slug: true, name: true, aliases: true, equipment: true },
  })
  return rows
}

function toView(job: {
  id: string
  status: string
  fileName: string | null
  parser: string | null
  createdAt: Date
  planId: string | null
  error: string | null
  parsed: Prisma.JsonValue
  warnings: Prisma.JsonValue
}): ImportView {
  const draft = (job.parsed as unknown as ImportDraft | null) ?? null
  return {
    id: job.id,
    status: job.status,
    fileName: job.fileName,
    parser: job.parser,
    createdAt: job.createdAt,
    planId: job.planId,
    error: job.error,
    draft,
    summary: draft ? summarize(draft) : null,
    warnings: (job.warnings as unknown as ImportWarning[] | null) ?? [],
    blockingIssues: draft && job.status === 'NEEDS_REVIEW' ? blockingIssues(draft) : [],
  }
}

/** Photos can only be read by Claude; there is no basic parser to fall back on. */
export class PhotoReadError extends Error {}

/**
 * Parse with Claude when available, else rules. Claude failures fall back to rules, except
 * for photos, which throw PhotoReadError instead.
 */
export async function parseProgram(text: string, accessToken?: string, importId?: string, photos?: PlanPhoto[]) {
  const notes: ImportWarning[] = []
  const fromPhotos = text.startsWith(PHOTOS_PREFIX)
  try {
    const result = await parseWithClaude(text, { accessToken, importId, photos })
    if (result) return { program: result.program, parser: result.parser, notes }
    if (fromPhotos) throw new PhotoReadError('Reading photos needs Claude, which is not set up here.')
  } catch (error) {
    if (error instanceof PhotoReadError) throw error
    const message = error instanceof LlmParseError ? error.message : 'The smart parser failed.'
    if (fromPhotos) throw new PhotoReadError(`${message} Your photos were not used up; try again in a minute.`)
    notes.push({ path: 'parser', message: `${message} Used the basic parser instead, so double-check the result.` })
  }
  return { program: parsePlanTextWithRules(text), parser: 'rules:v1', notes }
}

const PARSE_STALE_MS = 3 * 60_000
/** Reads running in this server, so a job is never read twice at once. */
const reading = new Map<string, Promise<void>>()

/**
 * Starts an import and answers straight away. The file is read here (fast); the plan itself is
 * read in the background, and the job moves from PARSING to NEEDS_REVIEW or FAILED. The phone
 * shows "Reading your plan" and checks back, so a slow read never times out the request, and
 * leaving the screen loses nothing. Sending the same plan again while it's being read, or
 * before it's reviewed, returns the same import instead of reading it twice.
 */
export async function createImport(input: {
  authId: string
  accessToken?: string
  file?: { buffer: Buffer; fileName: string | null; mimeType: string | null }

  photos?: PlanPhoto[]
  text?: string
  fileName?: string | null
}): Promise<ImportView> {
  const user = await requireUser(input.authId)
  const photos = input.photos?.length ? input.photos : null

  let sourceText: string
  try {
    sourceText = photos ? photosKey(photos) : input.file ? await extractPlanText(input.file) : (input.text ?? '').trim()
  } catch (error) {
    if (error instanceof ExtractError) throw new ServiceError('VALIDATION_FAILED', error.message, 400)
    throw new ServiceError('VALIDATION_FAILED', 'Could not read that file. Try a .docx, PDF or pasted text.', 400)
  }
  if (!sourceText) throw new ServiceError('VALIDATION_FAILED', 'That file has no readable text.', 400)
  if (sourceText.length > MAX_TEXT_CHARS) throw new ServiceError('VALIDATION_FAILED', 'That document is too long to import.', 400)

  const fileName = photos ? (photos.length === 1 ? 'Photo of your plan' : `${photos.length} photos of your plan`) : (input.file?.fileName ?? input.fileName ?? null)
  // One import at a time per person: the row lock makes the repeat check, Pro (or the free
  // first import), the daily limit and the new import one step, so parallel requests can't
  // all pass the checks before any of them is recorded.
  const { job, reused } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const same = await tx.importJob.findFirst({
      where: { userId: user.id, sourceText, createdAt: { gte: since }, status: { in: ['PARSING', 'NEEDS_REVIEW'] } },
      orderBy: { createdAt: 'desc' },
    })
    if (same) return { job: same, reused: true }

    await assertCanImport(user.id, tx)
    await assertImportQuota(user.id, tx)
    const created = await tx.importJob.create({
      data: {
        userId: user.id,
        status: 'PARSING',
        fileName,
        mimeType: photos ? 'image/jpeg' : (input.file?.mimeType ?? 'text/plain'),
        sourceText,
        ...(photos ? { photos: { create: photos.map((p, position) => ({ position, mimeType: p.mimeType, data: p.data })) } } : {}),
      },
    })
    return { job: created, reused: false }
  })
  if (reused) {
    if (job.status === 'PARSING') resumeIfStale(job, input.accessToken)
    return toView(job)
  }
  startReading(job.id, user.id, sourceText, input.accessToken)
  return toView(job)
}

function startReading(jobId: string, userId: string, sourceText: string, accessToken?: string) {
  if (reading.has(jobId)) return
  const run = readPlan(jobId, userId, sourceText, accessToken)
    .catch(async (error: unknown) => {
      console.error('Import read failed', jobId, error)
      await prisma.importJob
        .update({ where: { id: jobId }, data: { status: 'FAILED', error: 'Reading that plan failed. Try again; it won’t count against today’s imports.' } })
        .catch(() => undefined)
    })
    .finally(() => reading.delete(jobId))
  reading.set(jobId, run)
}

async function readPlan(jobId: string, userId: string, sourceText: string, accessToken?: string) {
  if (!sourceText.startsWith(PHOTOS_PREFIX)) return storeRead(jobId, userId, await parseProgram(sourceText, accessToken, jobId))
  // With an API key here, the photos are sent from here; otherwise parse-plan loads them itself.
  const photos = process.env.ANTHROPIC_API_KEY
    ? (await prisma.importPhoto.findMany({ where: { importId: jobId }, orderBy: { position: 'asc' } })).map((p) => ({ mimeType: 'image/jpeg' as const, data: Buffer.from(p.data) }))
    : undefined
  try {
    await storeRead(jobId, userId, await parseProgram(sourceText, accessToken, jobId, photos))
  } catch (error) {
    if (!(error instanceof PhotoReadError)) throw error
    // Failed imports don't count against the person, so trying again is free.
    await prisma.importJob.updateMany({ where: { id: jobId, status: 'PARSING' }, data: { status: 'FAILED', error: error.message } })
  } finally {
    await prisma.importPhoto.deleteMany({ where: { importId: jobId } }).catch(() => undefined)
  }
}

/** Plan photos are kept only until they are read; this is the longest any can stay. */
export const PHOTO_MAX_AGE_MS = 60 * 60_000

/**
 * Deletes plan photos that are still stored an hour on (a read cut off by a restart that nobody
 * came back to), and fails their imports so taking the photos again is free. Runs hourly.
 */
export async function expireUnreadPhotos(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - PHOTO_MAX_AGE_MS)
  const stale = await prisma.importPhoto.findMany({ where: { createdAt: { lt: before } }, select: { importId: true }, distinct: ['importId'] })
  if (stale.length === 0) return 0
  await prisma.importJob.updateMany({
    where: { id: { in: stale.map((p) => p.importId) }, status: 'PARSING' },
    data: { status: 'FAILED', error: 'Those photos weren’t read in time, so they were deleted. Take them again; it won’t count against today’s imports.' },
  })
  const { count } = await prisma.importPhoto.deleteMany({ where: { createdAt: { lt: before } } })
  return count
}

async function storeRead(jobId: string, userId: string, { program, parser, notes }: Awaited<ReturnType<typeof parseProgram>>) {
  const draft: ImportDraft = { program, matches: matchProgram(program, await libraryFor(userId)) }
  const issues = blockingIssues(draft)
  const failed = program.sessions.length === 0 || program.sessions.every((s) => s.exercises.length === 0)
  // Only a job still being read takes the result: one dismissed meanwhile stays dismissed.
  await prisma.importJob.updateMany({
    where: { id: jobId, status: 'PARSING' },
    data: {
      status: failed ? 'FAILED' : 'NEEDS_REVIEW',
      parsed: draft as unknown as Prisma.InputJsonValue,
      warnings: [...notes, ...collectWarnings(draft)] as unknown as Prisma.InputJsonValue,
      error: failed ? issues.join(' ') || 'No workout found in this document.' : null,
      parser,
    },
  })
}

function resumeIfStale(job: { id: string; userId: string; status: string; sourceText: string | null; updatedAt: Date }, accessToken?: string) {
  if (job.status !== 'PARSING' || reading.has(job.id) || !job.sourceText) return
  if (Date.now() - job.updatedAt.getTime() < PARSE_STALE_MS) return
  void prisma.importJob.update({ where: { id: job.id }, data: { updatedAt: new Date() } }).catch(() => undefined)
  startReading(job.id, job.userId, job.sourceText, accessToken)
}

/** For tests: wait for any background reads to finish. */
export async function settleReads() {
  await Promise.all([...reading.values()])
}

/**
 * "Try a sample plan": an import of the built-in sample program, ready for review. Read by
 * the rules parser, so there is no AI call and no quota. An unreviewed sample is reused.
 */
export async function createSampleImport(input: { authId: string }): Promise<ImportView> {
  const user = await requireUser(input.authId)
  const open = await prisma.importJob.findFirst({
    where: { userId: user.id, parser: SAMPLE_PARSER, status: 'NEEDS_REVIEW' },
    orderBy: { createdAt: 'desc' },
  })
  if (open) return toView(open)

  const program = parsePlanTextWithRules(SAMPLE_PLAN_TEXT)
  const draft: ImportDraft = { program, matches: matchProgram(program, await libraryFor(user.id)) }
  const job = await prisma.importJob.create({
    data: {
      userId: user.id,
      status: 'NEEDS_REVIEW',
      fileName: SAMPLE_PLAN_FILE_NAME,
      mimeType: 'text/plain',
      sourceText: SAMPLE_PLAN_TEXT,
      parsed: draft as unknown as Prisma.InputJsonValue,
      warnings: collectWarnings(draft) as unknown as Prisma.InputJsonValue,
      parser: SAMPLE_PARSER,
    },
  })
  return toView(job)
}

/**
 * A plan Claude built and sent through the connector, stored as an import draft so the
 * person reviews it on the usual import screen. Exercises are matched to the library the
 * same way as a file import: anything unsure is flagged, never guessed.
 */
export async function createImportFromProgram(input: {
  authId: string
  program: ParsedProgram
  sourceText: string
  maxPending: number
}): Promise<ImportView & { replacedImportIds: string[] }> {
  const user = await requireUser(input.authId)
  const program = parsedProgramSchema.parse(input.program)
  if (program.sessions.length === 0 || program.sessions.every((s) => s.exercises.length === 0)) {
    throw new ServiceError('VALIDATION_FAILED', 'The plan needs at least one session with exercises.', 400)
  }
  const draft: ImportDraft = { program, matches: matchProgram(program, await libraryFor(user.id)) }

  return prisma.$transaction(async (tx) => {
    const open = await tx.importJob.findMany({
      where: { userId: user.id, parser: CONNECTOR_PARSER, status: 'NEEDS_REVIEW' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    const replaced = open.slice(Math.max(0, input.maxPending - 1)).map((j) => j.id)
    if (replaced.length) {
      await tx.importJob.updateMany({
        where: { id: { in: replaced } },
        data: { status: 'FAILED', error: 'Replaced by a newer plan from Claude.' },
      })
    }
    const job = await tx.importJob.create({
      data: {
        userId: user.id,
        status: 'NEEDS_REVIEW',
        fileName: `${program.name} (from Claude)`,
        mimeType: 'application/json',
        sourceText: input.sourceText.slice(0, MAX_TEXT_CHARS),
        parsed: draft as unknown as Prisma.InputJsonValue,
        warnings: collectWarnings(draft) as unknown as Prisma.InputJsonValue,
        parser: CONNECTOR_PARSER,
      },
    })
    return { ...toView(job), replacedImportIds: replaced }
  })
}

async function ownedJob(authId: string, importId: string) {
  const user = await requireUser(authId)
  const job = await prisma.importJob.findFirst({ where: { id: importId, userId: user.id } })
  if (!job) throw new ServiceError('NOT_FOUND', 'Import not found.', 404)
  return { user, job }
}

export async function getImport(input: { authId: string; importId: string; accessToken?: string }) {
  const { job } = await ownedJob(input.authId, input.importId)
  resumeIfStale(job, input.accessToken)
  return toView(job)
}

export async function listImports(input: { authId: string }) {
  const user = await requireUser(input.authId)
  const jobs = await prisma.importJob.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 })
  return jobs.map(toView)
}

export interface MatchOverride {
  exerciseId: string | null
  alternativeExerciseId?: string | null
}

/**
 * Edits from the review screen. `program` replaces the parsed program (rows are
 * re-matched); `matches` confirms or changes individual rows by rowId.
 */
export async function updateImport(input: {
  authId: string
  importId: string
  program?: unknown
  matches?: Record<string, MatchOverride>
}) {
  const { user, job } = await ownedJob(input.authId, input.importId)
  if (job.status !== 'NEEDS_REVIEW') throw new ServiceError('VALIDATION_FAILED', 'This import can no longer be edited.', 409)

  let draft = job.parsed as unknown as ImportDraft
  const library = await libraryFor(user.id)

  if (input.program !== undefined) {
    const parsed = parsedProgramSchema.safeParse(input.program)
    if (!parsed.success) throw new ServiceError('VALIDATION_FAILED', 'The edited plan is not valid.', 400)
    const previous = new Map(draft.matches.map((m) => [`${m.writtenName}`, m]))
    const rematched = matchProgram(parsed.data, library).map((m) => {
      const prior = previous.get(m.writtenName)
      // Keep a user's earlier confirmation for the same written name.
      return prior && prior.status === 'matched' && m.status !== 'matched' ? { ...m, ...pick(prior), rowId: m.rowId } : m
    })
    draft = { program: parsed.data, matches: rematched }
  }

  if (input.matches) {
    const known = new Set(library.map((e) => e.id))
    const byId = new Map(library.map((e) => [e.id, e]))
    draft = {
      ...draft,
      matches: draft.matches.map((m) => {
        const o = input.matches![m.rowId]
        if (!o) return m
        if (o.exerciseId !== null && !known.has(o.exerciseId)) {
          throw new ServiceError('VALIDATION_FAILED', `Unknown exercise for ${m.writtenName}.`, 400)
        }
        const next: RowMatch = {
          ...m,
          status: o.exerciseId ? 'matched' : 'unmatched',
          exerciseId: o.exerciseId,
          confidence: 1,
        }
        if (o.alternativeExerciseId !== undefined && m.alternative) {
          next.alternative = {
            ...m.alternative,
            status: o.alternativeExerciseId ? 'matched' : 'unmatched',
            exerciseId: o.alternativeExerciseId && byId.has(o.alternativeExerciseId) ? o.alternativeExerciseId : null,
            confidence: 1,
          }
        }
        return next
      }),
    }
  }

  const updated = await prisma.importJob.update({
    where: { id: job.id },
    data: {
      parsed: draft as unknown as Prisma.InputJsonValue,
      warnings: collectWarnings(draft) as unknown as Prisma.InputJsonValue,
    },
  })
  return toView(updated)
}

function pick(m: RowMatch) {
  return { status: m.status, exerciseId: m.exerciseId, confidence: m.confidence }
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
}

/** Fills weekdays the plan didn't fix: each session goes on the next free day. */
export function assignWeekdays(program: ParsedProgram): number[] {
  const taken = new Set(program.sessions.map((s) => s.weekday).filter((d): d is number => d !== null))
  const rest = new Set(program.restWeekdays)
  let cursor = 0
  return program.sessions.map((s) => {
    if (s.weekday !== null) {
      cursor = s.weekday + 1
      return s.weekday
    }
    for (let i = 0; i < 7; i++) {
      const d = (cursor + i) % 7
      if (!taken.has(d) && !rest.has(d)) {
        taken.add(d)
        cursor = d + 1
        return d
      }
    }
    return cursor++ % 7
  })
}

function estimateWeeks(program: ParsedProgram) {
  const fromMilestones = Math.max(0, ...program.milestones.map((m) => m.weekEnd))
  return fromMilestones > 0 ? fromMilestones : 8
}

/**
 * Build the reviewed import into a plan. `activate: false` saves it to the person's plans
 * without touching their current plan; the week is set when they start it.
 */
export async function approveImport(input: { authId: string; importId: string; startsOn?: Date; activate?: boolean }) {
  const activate = input.activate !== false
  const { user, job } = await ownedJob(input.authId, input.importId)
  if (job.status === 'APPROVED' && job.planId) return { planId: job.planId, alreadyApproved: true }
  if (job.status !== 'NEEDS_REVIEW') throw new ServiceError('VALIDATION_FAILED', 'This import cannot be approved.', 409)

  const draft = job.parsed as unknown as ImportDraft
  const issues = blockingIssues(draft)
  if (issues.length) throw new ServiceError('VALIDATION_FAILED', issues.join(' '), 409, { issues })

  const { program } = draft
  const matchByRow = new Map(draft.matches.map((m) => [m.rowId, m]))
  const weekdays = assignWeekdays(program)

  const planId = await prisma.$transaction(async (tx) => {
    // 1. Custom exercises for anything the library doesn't have.
    const customIds = new Map<string, string>()
    async function ensureCustom(name: string, sourceNote: string | null): Promise<string> {
      const key = normalizeName(name)
      const cached = customIds.get(key)
      if (cached) return cached
      const slug = `u-${user.id.slice(-8)}-${slugify(name)}`
      const ex: Exercise = await tx.exercise.upsert({
        where: { slug },
        update: {},
        create: {
          slug,
          name: `${name} · ${user.id.slice(-4)}`,
          aliases: [name.toLowerCase()],
          muscleGroups: [],
          equipment: [],
          rationale: sourceNote ?? 'Added from your imported plan.',
          focusCues: [],
          alternativeIds: [],
          createdByUserId: user.id,
        },
      })
      customIds.set(key, ex.id)
      return ex.id
    }

    // 2. Only one active plan at a time. A plan saved for later leaves the current one alone.
    if (activate) await tx.plan.updateMany({ where: { userId: user.id, isActive: true }, data: { isActive: false } })

    const plan = await tx.plan.create({
      data: {
        userId: user.id,
        name: program.name,
        description: program.goal,
        goal: program.goal,
        source: 'IMPORT',
        weeksTotal: estimateWeeks(program),
        daysPerWeek: program.sessions.length,
        startsOn: input.startsOn ?? startOfWeek(new Date()),
        guidance: program.guidance as unknown as Prisma.InputJsonValue,
        progressionRules: (program.progression ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
        milestones: program.milestones as unknown as Prisma.InputJsonValue,
        isActive: activate,
      },
    })

    type Day = { weekday: number; kind: 'TRAINING' | 'REST'; index: number }
    const days: Day[] = [
      ...program.sessions.map((_, i) => ({ weekday: weekdays[i], kind: 'TRAINING' as const, index: i })),
      ...program.restWeekdays
        .filter((d) => !weekdays.includes(d))
        .map((d) => ({ weekday: d, kind: 'REST' as const, index: -1 })),
    ].sort((a, b) => a.weekday - b.weekday)

    let dayIndex = 0
    for (const day of days) {
      if (day.kind === 'REST') {
        await tx.session.create({
          data: {
            planId: plan.id,
            name: 'Rest & recovery',
            dayIndex: dayIndex++,
            weekday: day.weekday,
            kind: 'REST',
            note: program.guidance.restDayNote,
            estimatedMinutes: 0,
            focusAreas: [],
          },
        })
        continue
      }

      const s = program.sessions[day.index]
      const session = await tx.session.create({
        data: {
          planId: plan.id,
          name: s.name,
          dayIndex: dayIndex++,
          weekday: day.weekday,
          kind: 'TRAINING',
          subtitle: s.subtitle,
          note: s.note,
          estimatedMinutes: s.estimatedMinutes ?? 60,
          focusAreas: (s.subtitle ?? '').split(/,|&|•/).map((t) => t.trim().toLowerCase()).filter(Boolean),
          options:
            s.supersets.length || s.swaps.length
              ? ({ supersets: s.supersets, swaps: s.swaps } as Prisma.InputJsonValue)
              : Prisma.JsonNull,
        },
      })

      for (let ei = 0; ei < s.exercises.length; ei++) {
        const e = s.exercises[ei]
        const m = matchByRow.get(`s${day.index}e${ei}`)
        const exerciseId = m?.exerciseId ?? (await ensureCustom(e.name, e.notes))
        const altName = e.alternatives[0]
        const alternativeExerciseId = altName
          ? (m?.alternative?.exerciseId ?? (await ensureCustom(altName, null)))
          : null
        const equipmentNote = e.equipmentOptions.length ? `Use ${e.equipmentOptions.join(' or ')}.` : null
        await tx.sessionExercise.create({
          data: {
            sessionId: session.id,
            exerciseId,
            alternativeExerciseId,
            order: ei,
            sets: e.sets,
            repsMin: e.repsMin,
            repsMax: e.repsMax,
            perSide: e.perSide,
            amrap: e.amrap,
            restSeconds: e.restSeconds ?? 90,
            section: e.section,
            supersetGroup: supersetGroupOf(s.supersets, e.name),
            notes: [e.notes, equipmentNote].filter(Boolean).join(' ') || null,
            sourceText: e.sourceText,
            matchConfidence: m?.confidence ?? null,
          },
        })
      }
    }

    // 4. Version 1 snapshot, so later edits can roll back to exactly what was imported.
    const snapshot = await tx.plan.findUnique({
      where: { id: plan.id },
      include: { sessions: { orderBy: { dayIndex: 'asc' }, include: { exercises: { orderBy: { order: 'asc' } } } } },
    })
    await tx.planVersion.create({
      data: {
        planId: plan.id,
        versionNumber: 1,
        snapshot: JSON.parse(JSON.stringify(snapshot)),
        changeReason: `Imported from ${job.fileName ?? 'a written plan'}`,
        changedBy: 'user',
      },
    })

    await tx.importJob.update({ where: { id: job.id }, data: { status: 'APPROVED', planId: plan.id } })
    return plan.id
  }, { timeout: 30_000 })

  return { planId, alreadyApproved: false }
}

export const DISMISSED = 'Dismissed.'

/** Set aside an import the person doesn't want. `restore` brings it back (the Undo). */
export async function dismissImport(input: { authId: string; importId: string; restore?: boolean }) {
  const { job } = await ownedJob(input.authId, input.importId)
  if (input.restore) {
    if (job.status === 'NEEDS_REVIEW') return { status: job.status }
    if (job.status !== 'FAILED' || job.error !== DISMISSED) throw new ServiceError('VALIDATION_FAILED', 'This import cannot be restored.', 409)
    await prisma.importJob.update({ where: { id: job.id }, data: { status: 'NEEDS_REVIEW', error: null } })
    return { status: 'NEEDS_REVIEW' }
  }
  if (job.status === 'FAILED' && job.error === DISMISSED) return { status: job.status }
  if (job.status !== 'NEEDS_REVIEW') throw new ServiceError('VALIDATION_FAILED', 'Only a plan waiting for review can be dismissed.', 409)
  await prisma.importJob.update({ where: { id: job.id }, data: { status: 'FAILED', error: DISMISSED } })
  return { status: 'FAILED' }
}

function startOfWeek(d: Date) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = (x.getUTCDay() + 6) % 7
  x.setUTCDate(x.getUTCDate() - day)
  return x
}

export async function searchExercises(input: { authId: string; q?: string; limit?: number }) {
  const user = await requireUser(input.authId)
  const q = input.q?.trim()
  return prisma.exercise.findMany({
    where: {
      AND: [
        { OR: [{ createdByUserId: null }, { createdByUserId: user.id }] },
        q
          ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { aliases: { has: q.toLowerCase() } }] }
          : {},
      ],
    },
    orderBy: { name: 'asc' },

    take: Math.min(input.limit ?? 30, 500),
    select: {
      id: true,
      slug: true,
      name: true,
      aliases: true,
      createdByUserId: true,
      movementPattern: true,
      muscleGroups: true,
      equipment: true,
      rationale: true,
      focusCues: true,
      demoUrl: true,
    },
  })
}

/** Edit one of the person's own exercises. Steady's shared exercises can't be changed here. */
export async function updateCustomExercise(input: { authId: string; id: string; name?: string; rationale?: string; focusCues?: string[] }) {
  const user = await requireUser(input.authId)
  const found = await prisma.exercise.findFirst({ where: { id: input.id, createdByUserId: user.id }, select: { id: true } })
  if (!found) throw new ServiceError('NOT_FOUND', 'Only your own exercises can be edited.', 404)
  const name = input.name?.trim()
  if (name !== undefined && !name) throw new ServiceError('VALIDATION_FAILED', 'Give it a name.', 400)
  try {
    return await prisma.exercise.update({
      where: { id: input.id },
      data: {
        ...(name ? { name } : {}),
        ...(input.rationale !== undefined ? { rationale: input.rationale.trim() } : {}),
        ...(input.focusCues ? { focusCues: input.focusCues.map((c) => c.trim()).filter(Boolean) } : {}),
      },
      select: { id: true, slug: true, name: true, aliases: true, createdByUserId: true, movementPattern: true, muscleGroups: true, equipment: true, rationale: true, focusCues: true, demoUrl: true },
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new ServiceError('VALIDATION_FAILED', 'An exercise with that name already exists.', 409)
    throw error
  }
}

const normName = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')

/** The superset group ("S1", "S2", ...) the plan's notes put this exercise in, if any. */
export function supersetGroupOf(supersets: string[][], exerciseName: string): string | null {
  const name = normName(exerciseName)
  if (!name) return null
  const idx = supersets.findIndex((group) => group.some((n) => { const g = normName(n); return !!g && (name.includes(g) || g.includes(name)) }))
  return idx >= 0 ? `S${idx + 1}` : null
}
