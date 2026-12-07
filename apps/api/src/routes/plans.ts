import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { prisma } from '../db/client'
import { requireAuth, getAuthId } from '../middleware/auth'
import {
  STARTER_PLAN,
  STARTER_SESSIONS,
  getStarterPlanSlugs,
  getSuggestedWeightKg,
} from '../services/plan-templates'
import {
  ServiceError,
  approvePlanChange,
  proposePlanChange,
  rejectPlanChange,
  editPlan,
  rollbackPlan,
  currentPlanWeek,
} from '../services/tool-core'
import { readTimeZone } from '../services/time-zone'
import { planEditRequest } from '../services/plan-edits.schema'
import { afterApproval } from '../services/library-growth'
import { activatePlan, createBlankPlan, duplicatePlan, listPlans, setTargets } from '../services/plan-library'
import { revokeShares, sharePlan } from '../services/plan-share'
import { shareUrl } from './shares'
import { z } from 'zod'

const targetsRequest = z
  .object({
    targets: z
      .array(z.object({ sessionExerciseId: z.string().min(1).max(64), weightKg: z.number().min(0).max(1000).nullable() }).strict())
      .min(1)
      .max(60),
  })
  .strict()

/**
 * Factory to create plan routes with injectable auth middleware
 * Enables testing without real auth tokens
 */
export function createPlanRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()

  routes.use('*', auth)

  routes.get('/', async (c) => {
    try {
      return c.json(await listPlans(getAuthId(c)))
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { name?: unknown; days?: unknown } | null
    try {
      return c.json(await createBlankPlan(getAuthId(c), { name: String(body?.name ?? ''), days: Number(body?.days) }), 201)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/:id/duplicate', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null
    try {
      return c.json(await duplicatePlan(getAuthId(c), c.req.param('id'), typeof body?.name === 'string' ? body.name : undefined), 201)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/:id/activate', async (c) => {
    try {
      return c.json(await activatePlan(getAuthId(c), c.req.param('id')))
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  /** POST /api/v1/plans/:id/share: a read-only link to the plan's current version. */
  routes.post('/:id/share', async (c) => {
    try {
      const { token } = await sharePlan(getAuthId(c), c.req.param('id'))
      return c.json({ token, url: shareUrl(c, token) })
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.delete('/:id/share', async (c) => {
    try {
      return c.json(await revokeShares(getAuthId(c), c.req.param('id')))
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.put('/:id/targets', async (c) => {
    const parsed = targetsRequest.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return structuredError(c, 'VALIDATION_FAILED', 'Invalid targets.', 400)
    try {
      return c.json(await setTargets(getAuthId(c), c.req.param('id'), parsed.data.targets))
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.get('/:id', async (c) => {
    const id = c.req.param('id')
    const authId = getAuthId(c)
    if (!authId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const plan = await prisma.plan.findFirst({
      where: {
        id,
        user: { authId },
        deletedAt: null,
      },
      include: {
        sessions: {
          orderBy: { dayIndex: 'asc' },
          include: {
            exercises: {
              orderBy: { order: 'asc' },
              include: {
                exercise: true,
              },
            },
          },
        },
      },
    })

    if (!plan) {
      return c.json({ error: 'Plan not found' }, 404)
    }

    plan.currentWeek = await currentPlanWeek(plan, readTimeZone(c.req.header('X-Timezone')))
    return c.json(plan)
  })

  routes.patch('/:id', async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = planEditRequest.safeParse(raw)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return structuredError(c, 'VALIDATION_FAILED', issue?.message ?? 'Invalid edit.', 400, {
        field: issue?.path.join('.'),
      })
    }

    try {
      const plan = await editPlan({
        authId: getAuthId(c),
        planId: c.req.param('id'),
        baseVersion: parsed.data.baseVersion,
        edits: parsed.data.edits,
        idempotencyKey: parsed.data.idempotencyKey,
        channel: 'app',
        timeZone: readTimeZone(c.req.header('X-Timezone')),
      })
      return c.json(plan)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.get('/:id/versions', async (c) => {
    const id = c.req.param('id')

    const plan = await getOwnedPlan(c, id)
    if ('error' in plan) {
      return c.json({ error: plan.error }, plan.status)
    }

    // The list only; snapshots stay on the server (restore by number with /rollback).
    const versions = await prisma.planVersion.findMany({
      where: { planId: plan.id },
      orderBy: { versionNumber: 'desc' },
      select: { id: true, versionNumber: true, changeReason: true, changedBy: true, createdAt: true },
      take: 100,
    })

    return c.json(versions)
  })

  routes.post('/:id/propose-change', async (c) => {
    const id = c.req.param('id')
    const authId = getAuthId(c)
    const body = await readOptionalJson(c)

    try {
      const proposal = await proposePlanChange({
        authId,
        idempotencyKey: getIdempotencyKey(c, body),
        planId: id,
        reason: stringOrDefault(body.reason, ''),
        summary: typeof body.summary === 'string' ? body.summary : undefined,
        diff: body.diff,
        changes: body.changes,
        createdBy: typeof body.createdBy === 'string' ? body.createdBy : undefined,
        createdByChannel:
          typeof body.createdByChannel === 'string' ? body.createdByChannel : undefined,
        expiresAt:
          typeof body.expiresAt === 'string' || body.expiresAt === null
            ? body.expiresAt
            : undefined,
      })

      return c.json(proposal, 201)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.get('/:id/proposals/:proposalId', async (c) => {
    const id = c.req.param('id')
    const proposalId = c.req.param('proposalId')
    const proposal = await getOwnedProposal(c, id, proposalId)
    if ('error' in proposal) {
      return c.json({ error: proposal.error }, proposal.status)
    }

    return c.json(withProposalSafety(proposal))
  })

  /**
   * POST /api/v1/plans/:id/proposals/:proposalId/reject
   *
   * Reject a pending proposal without mutating the plan.
   */
  routes.post('/:id/proposals/:proposalId/reject', async (c) => {
    const id = c.req.param('id')
    const proposalId = c.req.param('proposalId')
    const authId = getAuthId(c)
    const body = await readOptionalJson(c)

    try {
      const rejected = await rejectPlanChange({
        authId,
        idempotencyKey: getIdempotencyKey(c, body),
        planId: id,
        proposalId,
        rejectedBy: typeof body.rejectedBy === 'string' ? body.rejectedBy : undefined,
        rejectionSource: typeof body.rejectionSource === 'string' ? body.rejectionSource : undefined,
      })

      return c.json(rejected)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  /**
   * POST /api/v1/plans/:id/proposals/:proposalId/approve
   *
   * Approve a stored proposal only if it is still pending, unexpired, and based
   * on the current plan version.
   */
  routes.post('/:id/proposals/:proposalId/approve', async (c) => {
    const id = c.req.param('id')
    const proposalId = c.req.param('proposalId')
    const authId = getAuthId(c)
    const body = await readOptionalJson(c)

    try {
      const approved = await approvePlanChange({
        authId,
        idempotencyKey: getIdempotencyKey(c, body),
        planId: id,
        proposalId,
        approvedBy: typeof body.approvedBy === 'string' ? body.approvedBy : undefined,
        approvalSource: typeof body.approvalSource === 'string' ? body.approvalSource : undefined,
      })

      void afterApproval(approved.userId, proposalId, c.req.header('authorization'))

      return c.json(approved)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/:id/apply-change', async (c) => {
    return structuredError(
      c,
      'UNSAFE_MUTATION_REQUEST',
      'Plan changes must be approved from a stored proposal.',
      422
    )
  })

  routes.post('/:id/rollback', async (c) => {
    const id = c.req.param('id')
    const authId = getAuthId(c)
    const body = await c.req.json()
    const { toVersion } = body

    try {
      const result = await rollbackPlan({
        authId,
        idempotencyKey: getIdempotencyKey(c, body),
        planId: id,
        toVersion,
        rolledBackBy: typeof body.rolledBackBy === 'string' ? body.rolledBackBy : undefined,
        actor: typeof body.actor === 'string' ? body.actor : undefined,
        channel: typeof body.channel === 'string' ? body.channel : undefined,
      })

      return c.json({
        success: result.success,
        message: result.message,
        restoredFromVersion: result.restoredFromVersion,
        currentVersion: result.currentVersion,
      })
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/assign', async (c) => {
    const authId = getAuthId(c)
    if (!authId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const user = await prisma.user.findUnique({
      where: { authId },
    })

    if (!user) {
      return c.json({ error: 'User not found for authenticated session' }, 400)
    }

    const neededSlugs = getStarterPlanSlugs()
    const exercises = await prisma.exercise.findMany({
      where: { slug: { in: neededSlugs } },
    })
    const exerciseMap = new Map(exercises.map((e) => [e.slug, e]))

    const missingSlugs = neededSlugs.filter((slug) => !exerciseMap.has(slug))
    if (missingSlugs.length > 0) {
      return c.json(
        {
          error: 'Missing exercises in database',
          missingSlugs,
          hint: 'Run npm run db:seed:exercises first',
        },
        500
      )
    }

    try {
      const plan = await prisma.$transaction(async (tx) => {
        const existingPlan = await tx.plan.findFirst({
          where: { userId: user.id, isActive: true },
        })

        if (existingPlan) {
          throw new ActivePlanExistsError(existingPlan.id)
        }

        const newPlan = await tx.plan.create({
          data: {
            userId: user.id,
            name: STARTER_PLAN.name,
            description: STARTER_PLAN.description,
            weeksTotal: STARTER_PLAN.weeksTotal,
            daysPerWeek: STARTER_PLAN.daysPerWeek,
            currentWeek: 1,
            currentVersion: 1,
            isActive: true,
          },
        })

        for (const sessionTemplate of STARTER_SESSIONS) {
          const session = await tx.session.create({
            data: {
              planId: newPlan.id,
              name: sessionTemplate.name,
              dayIndex: sessionTemplate.dayIndex,
              estimatedMinutes: sessionTemplate.estimatedMinutes,
              focusAreas: sessionTemplate.focusAreas,
            },
          })

          for (let i = 0; i < sessionTemplate.exercises.length; i++) {
            const exTemplate = sessionTemplate.exercises[i]
            const exercise = exerciseMap.get(exTemplate.slug)!

            const suggestedWeightKg = getSuggestedWeightKg(
              exTemplate.slug,
              user.experienceLevel,
              user.displayWeightUnit
            )

            await tx.sessionExercise.create({
              data: {
                sessionId: session.id,
                exerciseId: exercise.id,
                order: i,
                sets: exTemplate.sets,
                repsMin: exTemplate.repsMin,
                repsMax: exTemplate.repsMax,
                restSeconds: exTemplate.restSeconds,
                suggestedWeightKg,
                notes: exTemplate.notes ?? null,
              },
            })
          }
        }

        const planWithSessions = await tx.plan.findUnique({
          where: { id: newPlan.id },
          include: {
            sessions: {
              orderBy: { dayIndex: 'asc' },
              include: {
                exercises: {
                  orderBy: { order: 'asc' },
                  include: { exercise: true },
                },
              },
            },
          },
        })

        if (!planWithSessions) {
          throw new Error('Failed to fetch created plan')
        }

        await tx.planVersion.create({
          data: {
            planId: newPlan.id,
            versionNumber: 1,
            snapshot: JSON.parse(JSON.stringify(planWithSessions)),
            changeReason: 'Initial plan assignment',
            changedBy: 'system',
          },
        })

        return planWithSessions
      })

      return c.json(
        {
          plan,
          message: "Alright. Next 4 weeks are set. Start with Day 1 when you're ready.",
        },
        201
      )
    } catch (error) {
      if (error instanceof ActivePlanExistsError) {
        return c.json(
          {
            error: 'You already have an active plan. Deactivate it first.',
            activePlanId: error.activePlanId,
          },
          409
        )
      }
      throw error
    }
  })

  return routes
}

class ActivePlanExistsError extends Error {
  constructor(public activePlanId: string) {
    super('User already has an active plan')
    this.name = 'ActivePlanExistsError'
  }
}

async function getOwnedPlan(
  c: Context,
  planId: string
): Promise<{ id: string } | { error: string; status: 401 | 404 }> {
  const authId = getAuthId(c)
  if (!authId) {
    return { error: 'Unauthorized', status: 401 }
  }

  const plan = await prisma.plan.findFirst({
    where: {
      id: planId,
      user: { authId },
      deletedAt: null,
    },
    select: { id: true },
  })

  if (!plan) {
    return { error: 'Plan not found', status: 404 }
  }

  return plan
}

type OwnedProposal = {
  id: string
  status: string
  expiresAt: Date
  fromVersion: number
  plan: {
    currentVersion: number
  }
}

async function getOwnedProposal(
  c: Context,
  planId: string,
  proposalId: string
): Promise<OwnedProposal | { error: string; status: 401 | 404 }> {
  const authId = getAuthId(c)
  if (!authId) {
    return { error: 'Unauthorized', status: 401 }
  }

  const proposal = await prisma.planChangeProposal.findFirst({
    where: {
      id: proposalId,
      planId,
      plan: { user: { authId } },
    },
    include: {
      plan: {
        select: {
          currentVersion: true,
        },
      },
    },
  })

  if (!proposal) {
    return { error: 'Proposal not found', status: 404 }
  }

  return proposal
}

async function readOptionalJson(c: Context): Promise<Record<string, unknown>> {
  const rawBody = await c.req.text()
  if (!rawBody.trim()) {
    return {}
  }

  try {
    const parsed = JSON.parse(rawBody)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function withProposalSafety<T extends OwnedProposal>(proposal: T): T & {
  isExpired: boolean
  isStale: boolean
} {
  return {
    ...proposal,
    isExpired: isExpired(proposal),
    isStale: proposal.plan.currentVersion !== proposal.fromVersion,
  }
}

function isExpired(proposal: { expiresAt: Date }): boolean {
  return proposal.expiresAt.getTime() <= Date.now()
}

function structuredError(
  c: Context,
  code: string,
  message: string,
  status: ContentfulStatusCode,
  details: Record<string, unknown> = {},
  retryable = false
) {
  return c.json(
    {
      error: {
        code,
        message,
        retryable,
        details,
      },
    },
    status
  )
}

function serviceErrorResponse(c: Context, error: unknown) {
  if (error instanceof ServiceError) {
    return structuredError(c, error.code, error.message, error.status, error.details, error.retryable)
  }

  throw error
}

function getIdempotencyKey(c: Context, body: Record<string, unknown>): string | undefined {
  const header = c.req.header('Idempotency-Key')
  if (typeof header === 'string' && header.trim().length > 0) {
    return header
  }

  return typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined
}

function stringOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export const planRoutes = createPlanRoutes()
