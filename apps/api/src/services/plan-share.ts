import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../db/client'
import { cleanName, createPlanFrom, MAX_NAME, userId } from './plan-library'
import { ServiceError } from './tool-core'

/**
 * Sharing a plan: a link to one version of it. Anyone with the link can read it; a signed-in
 * person can copy it into their own plans. Owners can stop the link at any time.
 */

// A stored version snapshot, checked before it is shown or copied.
const snapshotSchema = z
  .object({
    name: z.string(),
    description: z.string().nullable().optional(),
    goal: z.string().nullable().optional(),
    weeksTotal: z.number(),
    daysPerWeek: z.number(),
    scheduleMode: z.enum(['FIXED', 'ROTATION']).nullable().optional(),
    weekStartsOn: z.number().nullable().optional(),
    guidance: z.unknown().optional(),
    progressionRules: z.unknown().optional(),
    milestones: z.unknown().optional(),
    sessions: z.array(
      z
        .object({
          name: z.string(),
          dayIndex: z.number(),
          weekday: z.number().nullable().optional(),
          kind: z.enum(['TRAINING', 'REST']).nullable().optional(),
          subtitle: z.string().nullable().optional(),
          note: z.string().nullable().optional(),
          options: z.unknown().optional(),
          estimatedMinutes: z.number().nullable().optional(),
          focusAreas: z.array(z.string()).nullable().optional(),
          exercises: z.array(
            z
              .object({
                exerciseId: z.string(),
                alternativeExerciseId: z.string().nullable().optional(),
                order: z.number(),
                customName: z.string().nullable().optional(),
                sets: z.number(),
                repsMin: z.number(),
                repsMax: z.number(),
                restSeconds: z.number(),
                warmupSets: z.number().int().min(0).max(4).nullable().optional(),
                perSide: z.boolean().nullable().optional(),
                amrap: z.boolean().nullable().optional(),
                section: z.string().nullable().optional(),
                supersetGroup: z.string().nullable().optional(),
                suggestedWeightKg: z.number().nullable().optional(),
                notes: z.string().nullable().optional(),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
  })
  .passthrough()

type Snapshot = z.infer<typeof snapshotSchema>

const newToken = () => randomBytes(16).toString('base64url')

/** The link for the plan's current version, reusing one already made for that version. */
export async function sharePlan(authId: string | null | undefined, planId: string) {
  const owner = await userId(authId)
  const plan = await prisma.plan.findFirst({ where: { id: planId, userId: owner, deletedAt: null }, select: { id: true, currentVersion: true } })
  if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  const existing = await prisma.planShare.findFirst({
    where: { planId: plan.id, versionNumber: plan.currentVersion, revokedAt: null },
    select: { token: true },
  })
  if (existing) return { token: existing.token }
  const share = await prisma.planShare.create({
    data: { token: newToken(), planId: plan.id, userId: owner, versionNumber: plan.currentVersion },
    select: { token: true },
  })
  return { token: share.token }
}

/** Stops every link to the plan. Copies people already made are theirs to keep. */
export async function revokeShares(authId: string | null | undefined, planId: string) {
  const owner = await userId(authId)
  const plan = await prisma.plan.findFirst({ where: { id: planId, userId: owner }, select: { id: true } })
  if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  const { count } = await prisma.planShare.updateMany({ where: { planId: plan.id, revokedAt: null }, data: { revokedAt: new Date() } })
  return { revoked: count }
}

async function loadShared(token: string): Promise<{ snapshot: Snapshot; names: Map<string, string> }> {
  const share = await prisma.planShare.findUnique({ where: { token }, select: { planId: true, versionNumber: true, revokedAt: true } })
  if (!share || share.revokedAt) throw new ServiceError('NOT_FOUND', 'This link has expired or was turned off.', 404)
  const version = await prisma.planVersion.findUnique({
    where: { planId_versionNumber: { planId: share.planId, versionNumber: share.versionNumber } },
    select: { snapshot: true },
  })
  const parsed = snapshotSchema.safeParse(version?.snapshot)
  if (!parsed.success) throw new ServiceError('NOT_FOUND', 'This plan can no longer be shown.', 404)
  const ids = [...new Set(parsed.data.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)))]
  const names = new Map((await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]))
  return { snapshot: parsed.data, names }
}

/** What anyone with the link sees: the plan's days and exercises, nothing about its owner. */
export async function getSharedPlan(token: string) {
  const { snapshot, names } = await loadShared(token)
  return {
    name: snapshot.name,
    goal: snapshot.goal ?? null,
    weeksTotal: snapshot.weeksTotal,
    daysPerWeek: snapshot.daysPerWeek,
    scheduleMode: snapshot.scheduleMode ?? 'FIXED',
    sessions: [...snapshot.sessions]
      .sort((a, b) => a.dayIndex - b.dayIndex)
      .map((s) => ({
        name: s.name,
        kind: s.kind ?? 'TRAINING',
        weekday: s.weekday ?? null,
        subtitle: s.subtitle ?? null,
        estimatedMinutes: s.estimatedMinutes ?? null,
        exercises: [...s.exercises]
          .sort((a, b) => a.order - b.order)
          .filter((e) => names.has(e.exerciseId))
          .map((e) => ({
            name: e.customName || names.get(e.exerciseId)!,
            sets: e.sets,
            repsMin: e.repsMin,
            repsMax: e.repsMax,
            perSide: e.perSide ?? false,
            amrap: e.amrap ?? false,
            restSeconds: e.restSeconds,
            warmupSets: e.warmupSets ?? 0,
            section: e.section ?? null,
            supersetGroup: e.supersetGroup ?? null,
          })),
      })),
  }
}

/** Copies the shared plan into the signed-in person's plans and makes it active. */
export async function copySharedPlan(authId: string | null | undefined, token: string) {
  const owner = await userId(authId)
  const { snapshot } = await loadShared(token)
  const name = cleanName(snapshot.name.slice(0, MAX_NAME))
  return prisma.$transaction((tx) => createPlanFrom(tx, owner, snapshot, { name, reason: 'Copied from a shared link', keepWeights: false }))
}
