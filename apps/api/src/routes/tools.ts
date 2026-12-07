/**
 * /api/v1/tools: the canonical workout and plan actions. Start, log, correct and finish a workout;
 * propose, approve, reject and roll back plan changes. Writes carry an idempotency key, so a
 * retried request never applies twice, and each route declares the capabilities it needs
 * (services/capabilities.ts). docs/openapi describes this surface; a test checks the two match.
 */
import { afterApproval } from '../services/library-growth'
import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { CONNECTOR_TOKEN_ERROR, getAuthId, verifyBearer } from '../middleware/auth'
import { readTimeZone } from '../services/time-zone'
import {
  checkToolRouteCapabilities,
  getToolRouteCapabilityRequirement,
} from '../services/capabilities'
import {
  ServiceError,
  approvePlanChange,
  completeWorkout,
  correctSet,
  discardWorkout,
  removeSet,
  logExtraSet,
  removeExtraSet,
  getPlanChangeProposal,
  getToolContext,
  logSet,
  proposePlanChange,
  recommendToday,
  rejectPlanChange,
  rollbackPlan,
  startWorkout,
} from '../services/tool-core'

export function createToolRoutes(auth: MiddlewareHandler = requireToolAuth) {
  const routes = new Hono()

  routes.use('*', auth)
  routes.use('*', requireToolCapability)

  routes.get('/context', async (c) => {
    try {
      const context = await getToolContext({ authId: getAuthId(c), timeZone: readTimeZone(c.req.header('x-timezone')) })
      return c.json(context)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/recommend-today', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const recommendation = await recommendToday({
        authId: getAuthId(c),
        timeAvailable: requiredNumberInRange(body.timeAvailable, 'timeAvailable', 5, 180),
        energyLevel: optionalEnergyLevel(body.energyLevel),
      })

      return c.json({
        ...recommendation,
        mutatesPlan: false,
      })
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/workouts/start', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const result = await startWorkout({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        planId: stringOrUndefined(body.planId),
        sessionId: stringOrUndefined(body.sessionId),
        energyLevel: optionalEnergyLevel(body.energyLevel),
        timeAvailable: numberOrUndefined(body.timeAvailable),
        startedAt: stringOrUndefined(body.startedAt),
        timeZone: stringOrUndefined(body.timeZone) ?? c.req.header('X-Timezone'),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })

      return c.json(result, 201)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.patch('/workouts/:id/log-set', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const result = await logSet({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        exerciseId: requiredString(body.exerciseId, 'exerciseId'),
        slot: optionalSlot(body.slot),
        setNumber: requiredNumber(body.setNumber, 'setNumber'),
        status: requiredSetStatus(body.status),
        reps: numberOrUndefined(body.reps),
        weight: numberOrUndefined(body.weight),
        weightKg: numberOrUndefined(body.weightKg),
        unit: optionalDisplayWeightUnit(body.unit),
        rir: numberOrUndefined(body.rir),
        loggedAt: stringOrUndefined(body.loggedAt),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })

      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.patch('/workouts/:id/correct-set', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const result = await correctSet({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        exerciseId: requiredString(body.exerciseId, 'exerciseId'),
        slot: optionalSlot(body.slot),
        setNumber: requiredNumber(body.setNumber, 'setNumber'),
        status: requiredSetStatus(body.status),
        reps: numberOrUndefined(body.reps),
        weight: numberOrUndefined(body.weight),
        weightKg: numberOrUndefined(body.weightKg),
        unit: optionalDisplayWeightUnit(body.unit),
        correctedBy: stringOrDefault(body.correctedBy, stringOrDefault(body.actor, 'agent')),
        correctionSource: stringOrDefault(body.correctionSource, stringOrDefault(body.channel, 'rest')),
        reason: stringOrUndefined(body.reason),
      })

      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/workouts/:id/remove-set', async (c) => {
    const body = await readOptionalJson(c)
    try {
      const result = await removeSet({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        exerciseId: requiredString(body.exerciseId, 'exerciseId'),
        slot: optionalSlot(body.slot),
        setNumber: requiredNumber(body.setNumber, 'setNumber'),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })
      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/workouts/:id/extra-set', async (c) => {
    const body = await readOptionalJson(c)
    try {
      const result = await logExtraSet({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        exerciseId: requiredString(body.exerciseId, 'exerciseId'),
        slot: optionalSlot(body.slot),
        kind: requiredString(body.kind, 'kind') as 'warmup' | 'drop',
        reps: numberOrUndefined(body.reps),
        weight: numberOrUndefined(body.weight),
        weightKg: numberOrUndefined(body.weightKg),
        unit: optionalDisplayWeightUnit(body.unit),
        loggedAt: stringOrUndefined(body.loggedAt),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })
      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/workouts/:id/remove-extra-set', async (c) => {
    const body = await readOptionalJson(c)
    try {
      const result = await removeExtraSet({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        exerciseId: requiredString(body.exerciseId, 'exerciseId'),
        slot: optionalSlot(body.slot),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })
      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/workouts/:id/discard', async (c) => {
    const body = await readOptionalJson(c)
    try {
      const result = await discardWorkout({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        finished: body.finished === true,
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })
      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/workouts/:id/complete', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const result = await completeWorkout({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        workoutId: c.req.param('id'),
        feeling: optionalFeeling(body.feeling),
        notes: stringOrUndefined(body.notes),
        endedAt: typeof body.endedAt === 'string' ? new Date(body.endedAt) : undefined,
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })

      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/plan-changes/propose', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const proposal = await proposePlanChange({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        planId: requiredString(body.planId, 'planId'),
        reason: requiredString(body.reason, 'reason'),
        summary: stringOrUndefined(body.summary),
        diff: body.diff,
        changes: body.changes,
        createdBy: stringOrDefault(body.createdBy, stringOrDefault(body.actor, 'agent')),
        createdByChannel: stringOrDefault(
          body.createdByChannel,
          stringOrDefault(body.channel, 'rest')
        ),
        expiresAt:
          typeof body.expiresAt === 'string' || body.expiresAt === null
            ? body.expiresAt
            : undefined,
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })

      return c.json(proposal, 201)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.get('/plan-changes/:id', async (c) => {
    try {
      const proposal = await getPlanChangeProposal({
        authId: getAuthId(c),
        proposalId: c.req.param('id'),
      })

      return c.json(proposal)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/plan-changes/:id/approve', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const proposal = await approvePlanChange({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        planId: requiredString(body.planId, 'planId'),
        proposalId: c.req.param('id'),
        approvedBy: stringOrDefault(body.approvedBy, stringOrDefault(body.actor, 'agent')),
        approvalSource: stringOrDefault(body.approvalSource, stringOrDefault(body.channel, 'rest')),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })
      void afterApproval(proposal.userId, c.req.param('id'), c.req.header('authorization'))

      return c.json(proposal)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/plan-changes/:id/reject', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const proposal = await rejectPlanChange({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        planId: requiredString(body.planId, 'planId'),
        proposalId: c.req.param('id'),
        rejectedBy: stringOrDefault(body.rejectedBy, stringOrDefault(body.actor, 'agent')),
        rejectionSource: stringOrDefault(body.rejectionSource, stringOrDefault(body.channel, 'rest')),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })

      return c.json(proposal)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  routes.post('/plans/:id/rollback', async (c) => {
    const body = await readOptionalJson(c)

    try {
      const result = await rollbackPlan({
        authId: getAuthId(c),
        idempotencyKey: getIdempotencyKey(c, body),
        planId: c.req.param('id'),
        toVersion: requiredNumber(body.toVersion, 'toVersion'),
        rolledBackBy: stringOrDefault(body.rolledBackBy, stringOrDefault(body.actor, 'agent')),
        actor: stringOrDefault(body.actor, 'agent'),
        channel: stringOrDefault(body.channel, 'rest'),
      })

      return c.json(result)
    } catch (error) {
      return serviceErrorResponse(c, error)
    }
  })

  return routes
}

const requireToolAuth = async (c: Context, next: () => Promise<void>) => {
  const authHeader = c.req.header('Authorization')

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return structuredError(c, 'UNAUTHORIZED', 'Missing or invalid bearer token.', 401)
  }

  let verified
  try {
    verified = await verifyBearer(authHeader)
  } catch {
    return structuredError(c, 'UNAUTHORIZED', 'Invalid or expired bearer token.', 401)
  }
  if (!verified) {
    return structuredError(c, 'UNAUTHORIZED', 'Missing or invalid bearer token.', 401)
  }
  if (verified.clientId) {
    return structuredError(c, CONNECTOR_TOKEN_ERROR.code, CONNECTOR_TOKEN_ERROR.message, 403)
  }

  c.set('authId', verified.sub)
  c.set('authEmail', verified.email)
  await next()
}

const requireToolCapability: MiddlewareHandler = async (c, next) => {
  const authId = getAuthId(c)
  if (!authId) {
    return structuredError(c, 'UNAUTHORIZED', 'Unauthorized.', 401)
  }

  const requirement = getToolRouteCapabilityRequirement(c.req.method, c.req.path)
  const grantedCapabilities = getGrantedCapabilities(c, requirement?.capabilities ?? [])
  const check = checkToolRouteCapabilities({
    method: c.req.method,
    pathname: c.req.path,
    grantedCapabilities,
  })

  if (!check.allowed) {
    return structuredError(
      c,
      check.error.code,
      check.error.message,
      403,
      check.error.details,
      check.error.retryable
    )
  }

  await next()
}

function getGrantedCapabilities(
  c: Context,
  firstPartyCapabilities: readonly string[]
): string[] {
  const header = c.req.header('X-Steady-Capabilities')
  if (!header || header.trim().length === 0) {
    return [...firstPartyCapabilities]
  }

  return header
    .split(',')
    .map((capability) => capability.trim())
    .filter(Boolean)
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

function serviceErrorResponse(c: Context, error: unknown) {
  if (error instanceof ServiceError) {
    return structuredError(c, error.code, error.message, error.status, error.details, error.retryable)
  }

  throw error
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

function getIdempotencyKey(c: Context, body: Record<string, unknown>): string | undefined {
  const header = c.req.header('Idempotency-Key')
  if (typeof header === 'string' && header.trim().length > 0) {
    return header.trim()
  }

  return typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined
}

function stringOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

/** A plan row id (sessionExerciseId). Anything else is ignored, so older apps keep working. */
function optionalSlot(value: unknown): string | undefined {
  const parsed = stringOrUndefined(value)
  return parsed && parsed.length <= 64 ? parsed : undefined
}

function requiredString(value: unknown, field: string): string {
  const parsed = stringOrUndefined(value)
  if (parsed) {
    return parsed
  }

  throw new ServiceError('VALIDATION_FAILED', `${field} is required.`, 400, { field })
}

function numberOrUndefined(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }

  return undefined
}

function requiredNumber(value: unknown, field: string): number {
  const parsed = numberOrUndefined(value)
  if (parsed !== undefined) {
    return parsed
  }

  throw new ServiceError('VALIDATION_FAILED', `${field} is required.`, 400, { field })
}

function requiredNumberInRange(
  value: unknown,
  field: string,
  min: number,
  max: number
): number {
  const parsed = requiredNumber(value, field)
  if (parsed >= min && parsed <= max) {
    return parsed
  }

  throw new ServiceError(
    'VALIDATION_FAILED',
    `${field} must be between ${min} and ${max}.`,
    400,
    { field, min, max }
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalEnergyLevel(value: unknown): 'LOW' | 'NORMAL' | 'HIGH' | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }

  if (isEnergyLevel(value)) {
    return value
  }

  throw new ServiceError('VALIDATION_FAILED', 'energyLevel must be one of: LOW, NORMAL, HIGH.', 400, {
    field: 'energyLevel',
  })
}

function isEnergyLevel(value: unknown): value is 'LOW' | 'NORMAL' | 'HIGH' {
  return value === 'LOW' || value === 'NORMAL' || value === 'HIGH'
}

function requiredSetStatus(value: unknown): 'done' | 'skipped' | 'adjusted' {
  if (isSetStatus(value)) {
    return value
  }

  throw new ServiceError('VALIDATION_FAILED', 'status must be one of: done, skipped, adjusted.', 400, {
    field: 'status',
  })
}

function isSetStatus(value: unknown): value is 'done' | 'skipped' | 'adjusted' {
  return value === 'done' || value === 'skipped' || value === 'adjusted'
}

function optionalDisplayWeightUnit(value: unknown): 'LBS' | 'KG' | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }

  if (isDisplayWeightUnit(value)) {
    return value
  }

  throw new ServiceError('VALIDATION_FAILED', 'unit must be one of: LBS, KG.', 400, {
    field: 'unit',
  })
}

function isDisplayWeightUnit(value: unknown): value is 'LBS' | 'KG' {
  return value === 'LBS' || value === 'KG'
}

function optionalFeeling(value: unknown): 'EASY' | 'RIGHT' | 'HARD' | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }

  if (isFeeling(value)) {
    return value
  }

  throw new ServiceError('VALIDATION_FAILED', 'feeling must be one of: EASY, RIGHT, HARD.', 400, {
    field: 'feeling',
  })
}

function isFeeling(value: unknown): value is 'EASY' | 'RIGHT' | 'HARD' {
  return value === 'EASY' || value === 'RIGHT' || value === 'HARD'
}

export const toolRoutes = createToolRoutes()
