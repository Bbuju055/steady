import type { Prisma } from '@prisma/client'
import { prisma } from '../db/client'
import { startOfWeek } from './schedule'
import { ServiceError } from './tool-core'

/**
 * A person's plans: list, start a blank one, copy one, switch which one is active.
 * Exactly one plan is active at a time; the others are kept, never deleted here.
 */

const snapshotInclude = {
  sessions: { orderBy: { dayIndex: 'asc' }, include: { exercises: { orderBy: { order: 'asc' } } } },
} as const

export async function userId(authId: string | null | undefined) {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user.id
}

async function saveVersionOne(tx: Prisma.TransactionClient, planId: string, reason: string) {
  const snapshot = await tx.plan.findUnique({ where: { id: planId }, include: snapshotInclude })
  await tx.planVersion.create({
    data: { planId, versionNumber: 1, snapshot: JSON.parse(JSON.stringify(snapshot)) as Prisma.InputJsonValue, changeReason: reason, changedBy: 'user' },
  })
}

export async function listPlans(authId: string | null | undefined) {
  const id = await userId(authId)
  return prisma.plan.findMany({
    where: { userId: id, deletedAt: null },
    orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    select: { id: true, name: true, isActive: true, source: true, updatedAt: true, _count: { select: { sessions: true, workoutLogs: true } } },
  })
}

export const MAX_NAME = 80

export function cleanName(name: string) {
  const n = name.trim().replace(/\s+/g, ' ')
  if (!n || n.length > MAX_NAME) throw new ServiceError('VALIDATION_FAILED', `A plan name needs 1 to ${MAX_NAME} characters.`, 400)
  return n
}

/** A new plan with `days` empty training days, made the active plan. */
export async function createBlankPlan(authId: string | null | undefined, input: { name: string; days: number }) {
  const owner = await userId(authId)
  const name = cleanName(input.name)
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 7) {
    throw new ServiceError('VALIDATION_FAILED', 'Pick 1 to 7 training days.', 400)
  }
  return prisma.$transaction(async (tx) => {
    await tx.plan.updateMany({ where: { userId: owner, isActive: true }, data: { isActive: false } })
    const plan = await tx.plan.create({
      data: { userId: owner, name, source: 'MANUAL', weeksTotal: 8, daysPerWeek: input.days, isActive: true },
    })
    for (let i = 0; i < input.days; i++) {
      await tx.session.create({
        data: { planId: plan.id, name: `Day ${i + 1}`, dayIndex: i, weekday: i, kind: 'TRAINING', estimatedMinutes: 45, focusAreas: [] },
      })
    }
    await saveVersionOne(tx, plan.id, 'Started from scratch')
    return { planId: plan.id }
  })
}

/** The parts of a plan a copy carries over. Matches both a Plan row with its sessions and a stored snapshot. */
export interface PlanSource {
  name: string
  description?: string | null
  goal?: string | null
  weeksTotal: number
  daysPerWeek: number
  scheduleMode?: 'FIXED' | 'ROTATION' | null
  weekStartsOn?: number | null
  guidance?: unknown
  progressionRules?: unknown
  milestones?: unknown
  sessions: {
    name: string
    dayIndex: number
    weekday?: number | null
    kind?: 'TRAINING' | 'REST' | null
    subtitle?: string | null
    note?: string | null
    options?: unknown
    estimatedMinutes?: number | null
    focusAreas?: string[] | null
    exercises: {
      exerciseId: string
      alternativeExerciseId?: string | null
      order: number
      customName?: string | null
      sets: number
      repsMin: number
      repsMax: number
      restSeconds: number
      warmupSets?: number | null
      perSide?: boolean | null
      amrap?: boolean | null
      section?: string | null
      supersetGroup?: string | null
      suggestedWeightKg?: number | null
      notes?: string | null
    }[]
  }[]
}

const json = (v: unknown) => (v ?? undefined) as Prisma.InputJsonValue | undefined

/**
 * Creates `source` as the owner's active plan, with version 1 recorded. Exercises missing from
 * the library are left out; the count comes back so the caller can say so.
 */
export async function createPlanFrom(
  tx: Prisma.TransactionClient,
  owner: string,
  source: PlanSource,
  opts: { name: string; reason: string; keepWeights: boolean },
) {
  const ids = [...new Set(source.sessions.flatMap((s) => s.exercises.flatMap((e) => [e.exerciseId, e.alternativeExerciseId ?? ''])).filter(Boolean))]
  const known = new Set((await tx.exercise.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((e) => e.id))
  let skipped = 0

  await tx.plan.updateMany({ where: { userId: owner, isActive: true }, data: { isActive: false } })
  const plan = await tx.plan.create({
    data: {
      userId: owner,
      name: opts.name,
      description: source.description ?? null,
      source: 'MANUAL',
      goal: source.goal ?? null,
      weeksTotal: source.weeksTotal,
      daysPerWeek: source.daysPerWeek,
      scheduleMode: source.scheduleMode ?? 'FIXED',
      weekStartsOn: source.weekStartsOn ?? 0,
      guidance: json(source.guidance),
      progressionRules: json(source.progressionRules),
      milestones: json(source.milestones),
      isActive: true,
    },
  })
  for (const s of source.sessions) {
    const session = await tx.session.create({
      data: {
        planId: plan.id,
        name: s.name,
        dayIndex: s.dayIndex,
        weekday: s.weekday ?? null,
        kind: s.kind ?? 'TRAINING',
        subtitle: s.subtitle ?? null,
        note: s.note ?? null,
        options: json(s.options),
        estimatedMinutes: s.estimatedMinutes ?? 45,
        focusAreas: s.focusAreas ?? [],
      },
    })
    let order = 0
    for (const e of [...s.exercises].sort((a, b) => a.order - b.order)) {
      if (!known.has(e.exerciseId)) {
        skipped++
        continue
      }
      await tx.sessionExercise.create({
        data: {
          sessionId: session.id,
          exerciseId: e.exerciseId,
          alternativeExerciseId: e.alternativeExerciseId && known.has(e.alternativeExerciseId) ? e.alternativeExerciseId : null,
          order: order++,
          customName: e.customName ?? null,
          sets: e.sets,
          repsMin: e.repsMin,
          repsMax: e.repsMax,
          restSeconds: e.restSeconds,
          warmupSets: e.warmupSets ?? 0,
          perSide: e.perSide ?? false,
          amrap: e.amrap ?? false,
          section: e.section ?? null,
          supersetGroup: e.supersetGroup ?? null,
          suggestedWeightKg: opts.keepWeights ? (e.suggestedWeightKg ?? null) : null,
          notes: e.notes ?? null,
        },
      })
    }
  }
  await saveVersionOne(tx, plan.id, opts.reason)
  return { planId: plan.id, skipped }
}

/** A copy of one of the person's plans, with all its days and exercises, made the active plan. */
export async function duplicatePlan(authId: string | null | undefined, planId: string, name?: string) {
  const owner = await userId(authId)
  const source = await prisma.plan.findFirst({ where: { id: planId, userId: owner, deletedAt: null }, include: snapshotInclude })
  if (!source) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  const copyName = cleanName(name ?? `${source.name} (copy)`.slice(0, MAX_NAME))
  return prisma.$transaction(async (tx) => {
    const { planId: id } = await createPlanFrom(tx, owner, source, { name: copyName, reason: `Copied from ${source.name}`, keepWeights: true })
    return { planId: id }
  })
}

/** Makes one of the person's plans the active one. */
export async function activatePlan(authId: string | null | undefined, planId: string) {
  const owner = await userId(authId)
  const plan = await prisma.plan.findFirst({ where: { id: planId, userId: owner, deletedAt: null }, select: { id: true, weekStartsOn: true, _count: { select: { workoutLogs: true } } } })
  if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  // A plan never trained (saved for later) starts its week 1 now, so milestone weeks line up.
  const fresh = plan._count.workoutLogs === 0
  await prisma.$transaction([
    prisma.plan.updateMany({ where: { userId: owner, isActive: true, id: { not: plan.id } }, data: { isActive: false } }),
    prisma.plan.update({ where: { id: plan.id }, data: fresh ? { isActive: true, startsOn: startOfWeek(new Date(), plan.weekStartsOn), currentWeek: 1, activatedAt: new Date() } : { isActive: true } }),
  ])
  return { planId: plan.id }
}

/**
 * Next-time weights accepted from the progression card after a workout. They are training
 * targets, not plan structure, so they update in place and don't add a plan version.
 */
export async function setTargets(
  authId: string | null | undefined,
  planId: string,
  targets: { sessionExerciseId: string; weightKg: number | null }[],
) {
  const owner = await userId(authId)
  const ids = [...new Set(targets.map((t) => t.sessionExerciseId))]
  const found = await prisma.sessionExercise.findMany({
    where: { id: { in: ids }, session: { planId, plan: { userId: owner } } },
    select: { id: true },
  })
  // A row taken out of the plan while the workout ran (from the Plan tab or Claude) just has
  // no next time; the rest still save, so finishing a workout never fails over it.
  const live = new Set(found.map((f) => f.id))
  const kept = targets.filter((t) => live.has(t.sessionExerciseId))
  if (kept.length) {
    await prisma.$transaction(
      kept.map((t) => prisma.sessionExercise.update({ where: { id: t.sessionExerciseId }, data: { suggestedWeightKg: t.weightKg } })),
    )
  }
  return { updated: live.size, skipped: ids.length - live.size }
}
