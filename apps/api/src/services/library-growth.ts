import { z } from 'zod'
import { prisma } from '../db/client'
import { CLAUDE_ORIGIN } from './custom-exercises'
import { checkFigure } from './figures/figure-check'
import type { FigureSpec } from './figures/rig'
import { normalizeName } from './import/match'
import { ServiceError } from './tool-core'

/**
 * Steady's library grows from what Claude adds. When someone approves a Claude change that
 * uses a custom exercise, it joins a shared waiting list. Claude drafts cues and a 3D pose
 * (draft-exercise Edge Function), the pose is collision-checked here with the same checker
 * the app's tests use, and a library reviewer approves or rejects it in the app. Approved ones join
 * the global library, and everyone's custom copy switches over to it.
 */

/** Custom exercises already folded into a library exercise; kept so old plan versions still resolve. */
export const MERGED_ORIGIN = 'claude-merged'
const MAX_ATTEMPTS = 2

/** People who may review drafts (Supabase auth ids, comma separated). */
export function isLibraryReviewer(authId: string | null | undefined) {
  if (!authId) return false
  return (process.env.LIBRARY_REVIEWER_AUTH_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean).includes(authId)
}

async function requireReviewer(authId: string) {
  if (!isLibraryReviewer(authId)) throw new ServiceError('FORBIDDEN_CAPABILITY', 'Only library reviewers can do this.', 403)
}

/** "Copenhagen plank · 5678" -> "Copenhagen plank". */
export function cleanCustomName(name: string) {
  return name.replace(/ · [0-9a-z]{4}$/i, '').trim()
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
}

/** Adds the Claude-made customs used by an approved proposal to the waiting list. */
export async function queueFromApprovedProposal(userId: string, proposalId: string) {
  const proposal = await prisma.planChangeProposal.findFirst({ where: { id: proposalId, userId }, select: { diff: true, createdByChannel: true } })
  const edits = (proposal?.diff as { edits?: { type?: string; exerciseId?: unknown }[] } | null)?.edits ?? []
  const ids = edits.filter((e) => (e.type === 'exercise.add' || e.type === 'exercise.swap') && typeof e.exerciseId === 'string').map((e) => e.exerciseId as string)
  return queueCustomExercises(userId, ids)
}

/** Adds the person's Claude-made customs among these exercise ids to the waiting list. */
export async function queueCustomExercises(userId: string, ids: string[]) {
  if (!ids.length) return 0
  const customs = await prisma.exercise.findMany({ where: { id: { in: ids }, createdByUserId: userId, origin: CLAUDE_ORIGIN }, select: { name: true } })
  for (const c of customs) {
    const name = cleanCustomName(c.name)
    const normalizedName = normalizeName(name)
    await prisma.libraryCandidate.upsert({
      where: { normalizedName },
      update: { requests: { increment: 1 } },
      create: { name, normalizedName },
    })
  }
  return customs.length
}

/** After a plan change is approved: queue its Claude exercises and start drafting. Never throws. */
export async function afterApproval(userId: string | undefined, proposalId: string | undefined, authorization: string | undefined) {
  if (!userId || !proposalId) return
  try {
    if (await queueFromApprovedProposal(userId, proposalId)) await draftWaiting(authorization?.replace(/^Bearer\s+/i, ''))
  } catch (error) {
    console.warn('library queue failed', error instanceof Error ? error.message : String(error))
  }
}

const draftSchema = z.object({
  movementPattern: z.enum(['squat', 'hinge', 'lunge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'core', 'arms', 'calves', 'carry']).nullable().catch(null),
  muscleGroups: z.array(z.string().max(40)).max(6),
  equipment: z.array(z.string().max(40)).max(6),
  difficulty: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']).catch('BEGINNER'),
  rationale: z.string().min(1).max(600),
  focusCues: z.array(z.string().min(1).max(120)).min(1).max(5),
  spec: z
    .object({ a: z.record(z.string(), z.unknown()), b: z.record(z.string(), z.unknown()), anchor: z.record(z.string(), z.unknown()), says: z.string() })
    .passthrough()
    .nullable(),
  note: z.string().max(1000).optional().default(''),
})
export type ExerciseDraft = z.infer<typeof draftSchema>

/** Collision findings for a drafted spec, or one line saying why it couldn't be posed. */
export function checkDraftSpec(spec: unknown): string[] {
  try {
    return checkFigure(spec as FigureSpec).map((p) => `${p.what} by ${p.mm} mm at t=${p.t.toFixed(2)}`)
  } catch (error) {
    return [`the spec could not be posed: ${error instanceof Error ? error.message : String(error)}`]
  }
}

async function callDrafter(candidateId: string, accessToken: string, previous?: unknown, problems?: string[]) {
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '')
  if (!supabaseUrl) throw new Error('Drafting is not configured.')
  const res = await fetch(`${supabaseUrl}/functions/v1/draft-exercise`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ candidateId, previous, problems }),
    signal: AbortSignal.timeout(280_000),
  })
  const body = (await res.json().catch(() => null)) as { draft?: unknown; error?: string } | null
  if (!res.ok || !body?.draft) {
    const error = new Error(body?.error ?? `Drafter error (${res.status}).`) as Error & { status: number }
    error.status = res.status
    throw error
  }
  return draftSchema.parse(body.draft)
}

/** Drafts one candidate: Claude's draft, a collision check, and one fix round when needed. */
export async function draftCandidate(candidateId: string, accessToken: string) {
  // Claim it, so two triggers never draft the same exercise at once.
  const claimed = await prisma.libraryCandidate.updateMany({
    where: { id: candidateId, status: { in: ['WAITING', 'FAILED'] }, attempts: { lt: MAX_ATTEMPTS * 2 } },
    data: { status: 'DRAFTING', error: null },
  })
  if (!claimed.count) return null
  try {
    let draft = await callDrafter(candidateId, accessToken)
    let problems = draft.spec ? checkDraftSpec(draft.spec) : []
    let attempts = 1
    while (draft.spec && problems.length && attempts < MAX_ATTEMPTS) {
      draft = await callDrafter(candidateId, accessToken, draft, problems)
      problems = draft.spec ? checkDraftSpec(draft.spec) : []
      attempts++
    }
    return await prisma.libraryCandidate.update({
      where: { id: candidateId },
      data: { status: 'DRAFTED', draft: draft as object, problems, attempts: { increment: attempts } },
    })
  } catch (error) {
    const status = (error as { status?: number }).status
    // Over today's cap: back in line for tomorrow, not a failure.
    return prisma.libraryCandidate.update({
      where: { id: candidateId },
      data: status === 429 ? { status: 'WAITING' } : { status: 'FAILED', error: error instanceof Error ? error.message.slice(0, 300) : 'Drafting failed.', attempts: { increment: 1 } },
    })
  }
}

/** Drafts what's waiting, oldest first, a few at a time. Never throws. */
export async function draftWaiting(accessToken: string | null | undefined, limit = 3) {
  if (!accessToken) return
  try {
    const waiting = await prisma.libraryCandidate.findMany({ where: { status: 'WAITING' }, orderBy: { createdAt: 'asc' }, take: limit, select: { id: true } })
    for (const c of waiting) await draftCandidate(c.id, accessToken)
  } catch (error) {
    console.warn('library drafting failed', error instanceof Error ? error.message : String(error))
  }
}

export async function listCandidates(authId: string) {
  await requireReviewer(authId)
  const rows = await prisma.libraryCandidate.findMany({
    where: { status: { in: ['WAITING', 'DRAFTING', 'DRAFTED', 'FAILED'] } },
    orderBy: [{ requests: 'desc' }, { createdAt: 'asc' }],
    take: 50,
  })
  return rows.map((r) => ({ ...r, slug: slugify(r.name) }))
}

export async function retryCandidate(authId: string, id: string, accessToken: string) {
  await requireReviewer(authId)
  await prisma.libraryCandidate.updateMany({ where: { id, status: { in: ['FAILED', 'DRAFTED'] } }, data: { status: 'WAITING', attempts: 0 } })
  void draftCandidate(id, accessToken)
  return { ok: true }
}

export async function rejectCandidate(authId: string, id: string) {
  await requireReviewer(authId)
  return prisma.libraryCandidate.update({ where: { id }, data: { status: 'REJECTED', reviewedBy: authId, reviewedAt: new Date() } })
}

/**
 * Approves a drafted exercise: it joins the global library (with its 3D figure when the
 * draft has one), and every person's custom copy of it switches to the library exercise.
 */
export async function approveCandidate(authId: string, id: string) {
  await requireReviewer(authId)
  const candidate = await prisma.libraryCandidate.findUnique({ where: { id } })
  if (!candidate || candidate.status !== 'DRAFTED' || !candidate.draft) throw new ServiceError('VALIDATION_FAILED', 'Only a drafted exercise can be approved.', 409)
  const draft = draftSchema.parse(candidate.draft)
  const problems = (candidate.problems as string[] | null) ?? []
  if (draft.spec && problems.length) throw new ServiceError('VALIDATION_FAILED', 'The 3D figure still clips. Redraft it or reject it.', 409, { problems })

  const slug = slugify(candidate.name)
  return prisma.$transaction(async (tx) => {
    // Already in the library under this name? Then link to it instead of adding a twin.
    const existing = await tx.exercise.findFirst({ where: { createdByUserId: null, OR: [{ slug }, { name: { equals: candidate.name, mode: 'insensitive' } }] } })
    const exercise =
      existing ??
      (await tx.exercise.create({
        data: {
          slug,
          name: candidate.name,
          aliases: [candidate.name.toLowerCase()],
          movementPattern: draft.movementPattern,
          muscleGroups: draft.muscleGroups,
          equipment: draft.equipment,
          difficulty: draft.difficulty,
          rationale: draft.rationale,
          focusCues: draft.focusCues,
          alternativeIds: [],
        },
      }))
    if (draft.spec) {
      await tx.figureSpec.upsert({
        where: { slug: exercise.slug },
        update: { spec: draft.spec as object, status: 'LIVE', source: 'claude', reviewedAt: new Date() },
        create: { slug: exercise.slug, spec: draft.spec as object, source: 'claude' },
      })
    }

    const customs = await tx.exercise.findMany({ where: { origin: CLAUDE_ORIGIN }, select: { id: true, name: true } })
    const twins = customs.filter((c) => normalizeName(cleanCustomName(c.name)) === candidate.normalizedName).map((c) => c.id)
    if (twins.length) {
      await tx.sessionExercise.updateMany({ where: { exerciseId: { in: twins } }, data: { exerciseId: exercise.id } })
      await tx.sessionExercise.updateMany({ where: { alternativeExerciseId: { in: twins } }, data: { alternativeExerciseId: exercise.id } })
      await tx.exercise.updateMany({ where: { id: { in: twins } }, data: { origin: MERGED_ORIGIN } })
    }

    const approved = await tx.libraryCandidate.update({
      where: { id },
      data: { status: 'APPROVED', exerciseId: exercise.id, reviewedBy: authId, reviewedAt: new Date() },
    })
    return { candidate: approved, exercise, switched: twins.length }
  })
}

/** Every live 3D figure, by exercise slug. */
export async function liveFigureSpecs() {
  const rows = await prisma.figureSpec.findMany({ where: { status: 'LIVE' }, select: { slug: true, spec: true, updatedAt: true } })
  const version = rows.reduce((max, r) => Math.max(max, r.updatedAt.getTime()), 0)
  return { version, specs: Object.fromEntries(rows.map((r) => [r.slug, r.spec])) }
}
