import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../db/client'
import { ServiceError, applyPlanEditsAs } from '../tool-core'
import type { PlanEdit } from '../plan-edits'
import { connectorUser } from './read'
import { requireAccess } from './permissions'
import { assertDailyProposalQuota, SOURCE } from './proposals'
import { deleteIfUnused, resolveNamedEdits, type NamedPlanEdit } from '../custom-exercises'
import { queueCustomExercises } from '../library-growth'

/**
 * Direct changes, for people who set Claude to Can edit. Every change is saved as a new
 * plan version and listed in Activity with Undo. Removing exercises and deleting a plan
 * take two calls: the first returns exactly what would go, Claude asks the person in the
 * chat, and only a second call with the confirmationId does it. A deleted plan keeps its
 * workout history and can be restored for 30 days.
 */

export const CONFIRM_MINUTES = 15
export const RESTORE_DAYS = 30

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue

function addedExerciseIds(edits: PlanEdit[]) {
  return edits.flatMap((e) => (e.type === 'exercise.add' || e.type === 'exercise.swap' ? [e.exerciseId] : []))
}

export async function editPlanDirect(
  authId: string,
  input: { planId: string; baseVersion: number; reason: string; edits: NamedPlanEdit[]; requestId?: string }
) {
  const user = await connectorUser(authId)
  await requireAccess(authId, user.id, 'edit', input.planId)
  if (input.edits.some((e) => e.type === 'exercise.remove')) {
    throw new ServiceError('VALIDATION_FAILED', 'Removing exercises needs the person\'s confirmation. Use remove_exercises for those, and edit_plan for the rest.', 400)
  }
  await assertDailyProposalQuota(user.id)
  const { edits, created } = await resolveNamedEdits(user.id, input.edits)
  let result: Awaited<ReturnType<typeof applyPlanEditsAs>>
  try {
    result = await applyPlanEditsAs({
      authId,
      planId: input.planId,
      baseVersion: input.baseVersion,
      edits,
      reason: input.reason,
      source: SOURCE,
      idempotencyKey: `claude:edit:${input.requestId ?? randomUUID()}`,
      onApplied: async (tx, info) => {
        await tx.connectorActivity.create({
          data: {
            userId: user.id,
            client: SOURCE,
            kind: 'plan.edit',
            planId: input.planId,
            planName: info.planName,
            summary: info.lines.length === 1 ? info.lines[0] : `${info.lines.length} changes to ${info.planName}`,
            lines: json(info.lines),
            fromVersion: info.fromVersion,
            toVersion: info.toVersion,
            confirmedAt: new Date(),
          },
        })
      },
    })
  } catch (error) {
    await deleteIfUnused(created).catch(() => 0)
    throw error
  }
  await queueCustomExercises(user.id, addedExerciseIds(edits)).catch(() => 0)
  return {
    saved: true,
    planVersion: result.toVersion,
    changes: result.lines,
    next: 'Saved to the plan. The person sees it in Steady under Claude\'s Activity and can undo it there.',
  }
}

async function pendingConfirmation(userId: string, id: string, kind: string, planId: string) {
  const row = await prisma.connectorActivity.findFirst({ where: { id, userId, kind, status: 'PENDING' } })
  if (!row || row.planId !== planId) throw new ServiceError('NOT_FOUND', 'That confirmation was not found. Call again without confirmationId to start over.', 404)
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
    await prisma.connectorActivity.update({ where: { id: row.id }, data: { status: 'EXPIRED' } })
    throw new ServiceError('VALIDATION_FAILED', `That confirmation expired after ${CONFIRM_MINUTES} minutes. Call again without confirmationId and ask the person again.`, 400)
  }
  return row
}

export async function removeExercises(
  authId: string,
  input: { planId: string; baseVersion: number; sessionExerciseIds: string[]; reason: string; confirmationId?: string }
) {
  const user = await connectorUser(authId)
  await requireAccess(authId, user.id, 'edit', input.planId)

  if (input.confirmationId) {
    const row = await pendingConfirmation(user.id, input.confirmationId, 'exercise.remove', input.planId)
    const edits = row.edits as unknown as PlanEdit[]
    const result = await applyPlanEditsAs({
      authId,
      planId: row.planId,
      baseVersion: row.fromVersion ?? input.baseVersion,
      edits,
      reason: input.reason,
      source: SOURCE,
      idempotencyKey: `claude:confirm:${row.id}`,
      onApplied: async (tx, info) => {
        await tx.connectorActivity.update({
          where: { id: row.id },
          data: { status: 'DONE', fromVersion: info.fromVersion, toVersion: info.toVersion, confirmedAt: new Date(), expiresAt: null },
        })
      },
    })
    return {
      removed: true,
      planVersion: result.toVersion,
      changes: result.lines,
      next: `Done. The person can put them back from Steady (Claude's Activity or Recently deleted) for ${RESTORE_DAYS} days.`,
    }
  }

  await assertDailyProposalQuota(user.id)
  const ids = [...new Set(input.sessionExerciseIds)]
  const plan = await prisma.plan.findFirst({ where: { id: input.planId, userId: user.id, deletedAt: null }, select: { name: true, currentVersion: true } })
  if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  if (plan.currentVersion !== input.baseVersion) {
    throw new ServiceError('STALE_PLAN_VERSION', `The plan is now at version ${plan.currentVersion}. Read it again first.`, 409, { currentVersion: plan.currentVersion }, true)
  }
  const rows = await prisma.sessionExercise.findMany({
    where: { id: { in: ids }, session: { planId: input.planId } },
    select: { id: true, sets: true, exercise: { select: { name: true } }, session: { select: { name: true } } },
  })
  if (rows.length !== ids.length) throw new ServiceError('NOT_FOUND', 'Some of those exercises are not in this plan. Read the plan again for the ids.', 404)
  const lines = rows.map((r) => `Remove ${r.exercise.name.replace(/ · [0-9a-z]{4}$/i, '')} (${r.sets} sets) from ${r.session.name}`)
  const pending = await prisma.connectorActivity.create({
    data: {
      userId: user.id,
      client: SOURCE,
      kind: 'exercise.remove',
      status: 'PENDING',
      planId: input.planId,
      planName: plan.name,
      summary: lines.length === 1 ? lines[0] : `Remove ${lines.length} exercises from ${plan.name}`,
      lines: json(lines),
      edits: json(ids.map((sessionExerciseId) => ({ type: 'exercise.remove', sessionExerciseId }))),
      fromVersion: plan.currentVersion,
      expiresAt: new Date(Date.now() + CONFIRM_MINUTES * 60_000),
    },
  })
  return {
    needsConfirmation: true,
    confirmationId: pending.id,
    ask: `${lines.join('; ')}. They can be put back from Steady for ${RESTORE_DAYS} days.`,
    next: `Nothing is removed yet. Show the person this and ask them to confirm in the chat. Only if they clearly say yes, call remove_exercises again with the same planId and this confirmationId within ${CONFIRM_MINUTES} minutes.`,
  }
}

export async function deletePlan(authId: string, input: { planId: string; confirmationId?: string }) {
  const user = await connectorUser(authId)
  await requireAccess(authId, user.id, 'edit', input.planId)
  const plan = await prisma.plan.findFirst({
    where: { id: input.planId, userId: user.id, deletedAt: null },
    select: { id: true, name: true, isActive: true, currentVersion: true, sessions: { select: { _count: { select: { exercises: true } } } }, _count: { select: { workoutLogs: true } } },
  })
  if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  if (plan.isActive) {
    throw new ServiceError('VALIDATION_FAILED', 'This is the plan the person is training on. They need to make another plan active in Steady before it can be deleted.', 409)
  }

  if (input.confirmationId) {
    const row = await pendingConfirmation(user.id, input.confirmationId, 'plan.delete', plan.id)
    const now = new Date()
    await prisma.$transaction([
      prisma.plan.update({ where: { id: plan.id }, data: { deletedAt: now, deletedBy: SOURCE, isActive: false } }),
      prisma.planChangeProposal.updateMany({ where: { planId: plan.id, status: 'PENDING' }, data: { status: 'EXPIRED', expiredAt: now } }),
      prisma.connectorActivity.update({ where: { id: row.id }, data: { status: 'DONE', confirmedAt: now, expiresAt: null, fromVersion: plan.currentVersion } }),
    ])
    return {
      deleted: true,
      next: `Done. "${plan.name}" is in Recently deleted in Steady for ${RESTORE_DAYS} days with its workout history, and the person can restore it from there.`,
    }
  }

  await assertDailyProposalQuota(user.id)
  const exercises = plan.sessions.reduce((n, s) => n + s._count.exercises, 0)
  const days = plan.sessions.length
  const logs = plan._count.workoutLogs
  const detail = `${days} day${days === 1 ? '' : 's'}, ${exercises} exercise${exercises === 1 ? '' : 's'}, ${logs} logged session${logs === 1 ? '' : 's'}`
  const pending = await prisma.connectorActivity.create({
    data: {
      userId: user.id,
      client: SOURCE,
      kind: 'plan.delete',
      status: 'PENDING',
      planId: plan.id,
      planName: plan.name,
      summary: `Deleted plan "${plan.name}"`,
      lines: json([detail]),
      expiresAt: new Date(Date.now() + CONFIRM_MINUTES * 60_000),
    },
  })
  return {
    needsConfirmation: true,
    confirmationId: pending.id,
    ask: `Delete plan "${plan.name}"? ${detail}. It moves to Recently deleted in Steady for ${RESTORE_DAYS} days, then it's gone. Workout history is kept either way.`,
    next: `Nothing is deleted yet. Show the person this and ask them to confirm in the chat. Only if they clearly say yes, call delete_plan again with the same planId and this confirmationId within ${CONFIRM_MINUTES} minutes.`,
  }
}
