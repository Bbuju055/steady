import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../../db/client'
import { ServiceError, proposePlanEdits, PLAN_EDITS_DIFF_KIND } from '../tool-core'
import { CONNECTOR_PARSER, createImportFromProgram, DISMISSED } from '../import/service'
import { emptyGuidance, type ParsedProgram } from '../import/schema'
import { summarize, type ImportDraft } from '../import/review'
import { connectorUser } from './read'
import { deleteIfUnused, resolveNamedEdits, sweepUnusedClaudeExercises, type NamedPlanEdit } from '../custom-exercises'
import { planEdit } from '../plan-edits.schema'
import { CONNECTOR_LIMITS, isDemoAuthId } from './limits'
import { requireAccess } from './permissions'

/**
 * Proposals: changes Claude sends that reach the person's plans only once they approve
 * them in the Steady app. (With Can edit, Claude can also save changes directly; see actions.ts.)
 */

export const SOURCE = 'claude'

/** Proposals, new plans and direct changes together count toward one daily limit. */
export async function assertDailyProposalQuota(userId: string) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [changes, plans, direct] = await Promise.all([
    prisma.planChangeProposal.count({ where: { userId, createdByChannel: SOURCE, createdAt: { gte: since } } }),
    prisma.importJob.count({ where: { userId, parser: CONNECTOR_PARSER, createdAt: { gte: since } } }),
    prisma.connectorActivity.count({ where: { userId, client: SOURCE, createdAt: { gte: since } } }),
  ])
  if (changes + plans + direct >= CONNECTOR_LIMITS.proposalsPerDay) {
    throw new ServiceError(
      'RATE_LIMITED',
      `Claude has made ${CONNECTOR_LIMITS.proposalsPerDay} plan changes or proposals in the last 24 hours, the daily limit. Try again tomorrow.`,
      429,
      { limit: CONNECTOR_LIMITS.proposalsPerDay, windowHours: 24 },
      true
    )
  }
}

const expiresInHours = (authId: string) => (isDemoAuthId(authId) ? 24 : 7 * 24)

export async function proposeChanges(
  authId: string,
  input: { planId: string; baseVersion: number; edits: NamedPlanEdit[]; reason: string; requestId?: string }
) {
  const user = await connectorUser(authId)
  await requireAccess(authId, user.id, 'suggest', input.planId)
  await assertDailyProposalQuota(user.id)

  await sweepUnusedClaudeExercises(user.id).catch(() => 0)
  const { edits, created } = await resolveNamedEdits(user.id, input.edits)
  let proposal: Awaited<ReturnType<typeof proposePlanEdits>>
  try {
    proposal = await proposePlanEdits({
      authId,
      planId: input.planId,
      baseVersion: input.baseVersion,
      edits,
      reason: input.reason,
      source: SOURCE,
      maxPending: CONNECTOR_LIMITS.maxPending,
      expiresInHours: expiresInHours(authId),
      idempotencyKey: `claude:${input.requestId ?? randomUUID()}`,
    })
  } catch (error) {
    await deleteIfUnused(created).catch(() => 0)
    throw error
  }
  return {
    proposalId: proposal.id,
    status: proposal.status,
    summary: proposal.summary,
    changes: proposal.lines,
    expiresAt: proposal.expiresAt,
    replacedOlderProposals: proposal.replacedProposalIds.length,
    next: 'Waiting for the person to approve or reject it in the Steady app. Nothing has changed yet.',
  }
}

const sid = z.string().min(1).max(64)
const exerciseName = z.string().trim().min(2).max(80).describe('Exercise name. Steady uses its library exercise when one matches, otherwise adds it as a custom exercise.')
export const connectorPlanEdit = z.union([
  planEdit,
  z
    .object({
      type: z.literal('exercise.add'),
      sessionId: sid,
      exerciseName,
      sets: z.number().int(),
      repsMin: z.number().int(),
      repsMax: z.number().int(),
      restSeconds: z.number().int(),
      customName: z.string().max(4000).optional(),
      warmupSets: z.number().int().optional(),
    })
    .strict(),
  z.object({ type: z.literal('exercise.swap'), sessionExerciseId: sid, exerciseName, customName: z.string().max(4000).optional() }).strict(),
])

const weekday = z.number().int().min(0).max(6)
const text = (max: number) => z.string().trim().min(1).max(max)

export const newPlanExercise = z.object({
  name: text(120).describe('Exercise name, e.g. "Barbell Bench Press"'),
  sets: z.number().int().min(1).max(20),
  repsMin: z.number().int().min(0).max(200).describe('Lowest rep target; 0 with amrap for max reps'),
  repsMax: z.number().int().min(0).max(200).optional().describe('Highest rep target; leave out for a fixed target'),
  perSide: z.boolean().optional().describe('Reps are per side, leg or arm'),
  amrap: z.boolean().optional().describe('As many reps as possible'),
  restSeconds: z.number().int().min(0).max(900).optional(),
  notes: z.string().max(500).optional(),
  section: z.string().max(60).optional().describe('Block label inside the session, e.g. "Core"'),
  alternatives: z.array(text(120)).max(4).optional().describe('Other exercises allowed in this slot'),
})

export const newPlanSession = z.object({
  name: text(80),
  weekday: weekday.optional().describe('0 = Monday ... 6 = Sunday, for plans on fixed days'),
  subtitle: z.string().max(120).optional().describe('Focus line, e.g. "Chest, shoulders, triceps"'),
  note: z.string().max(1000).optional(),
  estimatedMinutes: z.number().int().min(10).max(240).optional(),
  exercises: z.array(newPlanExercise).min(1).max(20),
  supersets: z.array(z.array(text(120)).min(2).max(4)).max(6).optional().describe('Groups of exercise names done back to back'),
})

export const newPlan = z.object({
  name: text(80),
  goal: z.string().max(300).optional(),
  restWeekdays: z.array(weekday).max(7).optional(),
  sessions: z.array(newPlanSession).min(1).max(7),
  progressionRules: z.array(z.string().max(300)).max(10).optional().describe('How to progress, one rule per line'),
  warmup: z.array(z.string().max(200)).max(10).optional(),
  notes: z.array(z.object({ title: text(80), text: text(1000) })).max(10).optional(),
})

export type NewPlan = z.infer<typeof newPlan>

function repsLine(e: z.infer<typeof newPlanExercise>) {
  if (e.amrap) return 'max reps'
  const max = e.repsMax ?? e.repsMin
  return e.repsMin === max ? `${e.repsMin}` : `${e.repsMin}-${max}`
}

/** The plan in the importer's own format, so the review screen and approval work unchanged. */
export function toParsedProgram(plan: NewPlan): ParsedProgram {
  const guidance = emptyGuidance()
  guidance.warmup = plan.warmup ?? []
  guidance.notes = plan.notes ?? []
  return {
    name: plan.name,
    goal: plan.goal ?? null,
    restWeekdays: plan.restWeekdays ?? [],
    sessions: plan.sessions.map((s, i) => ({
      name: s.name,
      dayNumber: i + 1,
      weekday: s.weekday ?? null,
      subtitle: s.subtitle ?? null,
      estimatedMinutes: s.estimatedMinutes ?? null,
      note: s.note ?? null,
      exercises: s.exercises.map((e) => ({
        name: e.name,
        section: e.section ?? null,
        sets: e.sets,
        repsMin: e.amrap ? 0 : e.repsMin,
        repsMax: e.amrap ? 0 : (e.repsMax ?? e.repsMin),
        perSide: e.perSide ?? false,
        amrap: e.amrap ?? false,
        restSeconds: e.restSeconds ?? null,
        notes: e.notes ?? null,
        alternatives: e.alternatives ?? [],
        equipmentOptions: [],
        sourceText: `${e.name}: ${e.sets} x ${repsLine(e)}${e.perSide ? ' / side' : ''}`,
      })),
      supersets: s.supersets ?? [],
      swaps: [],
    })),
    progression: plan.progressionRules?.length ? { kind: 'custom', incrementLbCompound: null, incrementLbIsolation: null, stallWeeks: null, rules: plan.progressionRules } : null,
    milestones: [],
    guidance,
  }
}

function planText(plan: NewPlan) {
  return [
    plan.name,
    plan.goal ?? '',
    ...plan.sessions.flatMap((s) => ['', s.name, ...s.exercises.map((e) => `- ${e.name}: ${e.sets} x ${repsLine(e)}${e.perSide ? ' / side' : ''}`)]),
  ].join('\n')
}

export async function proposeNewPlan(authId: string, plan: NewPlan) {
  const user = await connectorUser(authId)
  await requireAccess(authId, user.id, 'suggest')
  await assertDailyProposalQuota(user.id)
  const view = await createImportFromProgram({
    authId,
    program: toParsedProgram(plan),
    sourceText: planText(plan),
    maxPending: CONNECTOR_LIMITS.maxPending,
  })
  const draft = view.draft as ImportDraft
  const unsure = draft.matches.filter((m) => m.status !== 'matched')
  return {
    importId: view.id,
    status: 'waiting_for_review',
    summary: view.summary,
    // The person confirms these on the review screen; unmatched ones can't start until they do.
    exercisesToConfirm: unsure.map((m) => ({ name: m.writtenName, match: m.status, closest: m.candidates[0]?.name ?? null })),
    replacedOlderPlans: view.replacedImportIds.length,
    next: 'The person reviews this plan in the Steady app and starts it from there. Nothing has changed yet.',
  }
}

export async function listConnectorProposals(authId: string) {
  const user = await connectorUser(authId)
  const [changes, plans] = await Promise.all([
    prisma.planChangeProposal.findMany({
      where: { userId: user.id, createdByChannel: SOURCE },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { plan: { select: { name: true, currentVersion: true } } },
    }),
    prisma.importJob.findMany({
      where: { userId: user.id, parser: CONNECTOR_PARSER },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, status: true, fileName: true, createdAt: true, planId: true, error: true, plan: { select: { isActive: true, _count: { select: { workoutLogs: true } } } } },
    }),
  ])
  const now = Date.now()
  return {
    planChanges: changes.map((p) => ({
      proposalId: p.id,
      plan: p.plan.name,
      summary: p.summary,
      reason: p.reason,
      status: p.status === 'PENDING' && p.expiresAt.getTime() <= now ? 'EXPIRED' : p.status,
      outdated: p.status === 'PENDING' && p.plan.currentVersion !== p.fromVersion,
      sentAt: p.createdAt.toISOString(),
      decidedAt: (p.approvedAt ?? p.rejectedAt ?? p.expiredAt)?.toISOString() ?? null,
    })),
    newPlans: plans.map((j) => ({
      importId: j.id,
      name: j.fileName,
      status: j.status === 'APPROVED' ? (j.plan && !j.plan.isActive && j.plan._count.workoutLogs === 0 ? 'SAVED' : 'STARTED') : j.status === 'NEEDS_REVIEW' ? 'PENDING' : j.error === DISMISSED ? 'DISMISSED' : j.error ? 'REPLACED' : j.status,
      planId: j.planId,
      sentAt: j.createdAt.toISOString(),
    })),
  }
}

/** What the app shows on its "From Claude" card. */
export async function connectorInbox(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  const now = new Date()
  const [changes, plans] = await Promise.all([
    prisma.planChangeProposal.findMany({
      where: { userId: user.id, createdByChannel: SOURCE, status: 'PENDING', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      include: { plan: { select: { id: true, name: true, currentVersion: true } } },
    }),
    prisma.importJob.findMany({
      where: { userId: user.id, parser: CONNECTOR_PARSER, status: 'NEEDS_REVIEW' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, fileName: true, createdAt: true, parsed: true },
    }),
  ])
  return {
    planChanges: changes.map((p) => {
      const diff = p.diff as { kind?: string; lines?: unknown }
      return {
        id: p.id,
        planId: p.planId,
        planName: p.plan.name,
        summary: p.summary,
        reason: p.reason,
        lines: diff?.kind === PLAN_EDITS_DIFF_KIND && Array.isArray(diff.lines) ? diff.lines.filter((l): l is string => typeof l === 'string') : [p.summary],
        outdated: p.plan.currentVersion !== p.fromVersion,
        createdAt: p.createdAt.toISOString(),
        expiresAt: p.expiresAt.toISOString(),
      }
    }),
    newPlans: plans.map((j) => {
      const draft = j.parsed as unknown as ImportDraft | null
      return {
        importId: j.id,
        name: draft?.program.name ?? j.fileName ?? 'New plan',
        summary: draft ? summarize(draft) : null,
        createdAt: j.createdAt.toISOString(),
      }
    }),
  }
}
