import { createHash, randomUUID } from 'node:crypto'
import { sweepUnusedClaudeExercises } from './custom-exercises'
import type {
  DisplayWeightUnit,
  EnergyLevel,
  Feeling,
  User,
  WorkoutLog,
} from '@prisma/client'
import { Prisma } from '@prisma/client'
import { prisma } from '../db/client'
import { getRecommendation, type Recommendation } from './decision-engine'
import { voice, type UserHistory } from './voice'
import { normalizeWeightInput, WeightValidationError } from '../utils/weight'
import { applyPlanEdits, type PlanEdit } from './plan-edits'
import { readTimeZone, wallClock } from './time-zone'
import { dateKey, nextSession, parseWeekAnchor, parseWeekChanges, planWeek, startOfWeek, workoutTime, type ScheduleMode, type SchedulePlan, type ScheduleSession, type WeekAnchor, type WeekMove } from './schedule'

export type StructuredErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN_CAPABILITY'
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_IDEMPOTENCY_KEY'
  | 'IDEMPOTENCY_CONFLICT'
  | 'STALE_PROPOSAL'
  | 'EXPIRED_PROPOSAL'
  | 'UNSAFE_MUTATION_REQUEST'
  | 'STALE_PLAN_VERSION'
  | 'RATE_LIMITED'
  | 'PRO_REQUIRED'
  | 'UNAVAILABLE'
  | 'WORKOUT_IN_PROGRESS'

export class ServiceError extends Error {
  constructor(
    public code: StructuredErrorCode,
    message: string,
    public status: 400 | 401 | 402 | 403 | 404 | 409 | 422 | 429 | 503,
    public details: Record<string, unknown> = {},
    public retryable = false
  ) {
    super(message)
    this.name = 'ServiceError'
  }
}

export interface AuthenticatedServiceInput {
  authId: string | null | undefined
}

export interface IdempotentServiceInput extends AuthenticatedServiceInput {
  idempotencyKey?: string
  actor?: string
  channel?: string
}

export interface RecommendTodayInput extends AuthenticatedServiceInput {
  timeAvailable: number
  energyLevel?: EnergyLevel
}

export interface StartWorkoutInput extends IdempotentServiceInput {
  planId?: string
  sessionId?: string
  energyLevel?: EnergyLevel
  timeAvailable?: number
  /** When the workout really began, for one saved again after the server lost it. Ignored unless within the last day. */
  startedAt?: string

  timeZone?: string
}

export interface LogSetInput extends IdempotentServiceInput {
  workoutId: string
  exerciseId: string
  /** The plan row (sessionExerciseId), so an exercise listed twice in a session keeps two sets of logs. */
  slot?: string
  setNumber: number
  status: ExerciseLogSetStatus
  reps?: number
  weight?: number
  weightKg?: number
  unit?: DisplayWeightUnit

  rir?: number

  loggedAt?: string
}

/** A warm-up before the working sets, or a drop set right after one. Neither counts as a working set. */
export interface LogExtraSetInput extends IdempotentServiceInput {
  workoutId: string
  exerciseId: string
  /** The plan row (sessionExerciseId), so an exercise listed twice in a session keeps two sets of logs. */
  slot?: string
  kind: ExtraSetKind
  reps?: number
  weight?: number
  weightKg?: number
  unit?: DisplayWeightUnit

  loggedAt?: string
}

export interface CorrectSetInput extends LogSetInput {
  correctedBy?: string
  correctionSource?: string
  reason?: string
}

export interface RemoveSetInput extends IdempotentServiceInput {
  workoutId: string
  exerciseId: string
  /** The plan row (sessionExerciseId), so an exercise listed twice in a session keeps two sets of logs. */
  slot?: string
  setNumber: number
}

export interface CompleteWorkoutInput extends IdempotentServiceInput {
  workoutId: string
  feeling?: Feeling
  notes?: string

  endedAt?: Date
}

/** The end time a phone sends is used only when it is after the start and not in the future. */
export function completionTime(endedAt: Date | undefined, startedAt: Date, now: Date): Date {
  if (!endedAt || Number.isNaN(endedAt.getTime())) return now
  if (endedAt.getTime() > now.getTime()) return now
  if (endedAt.getTime() < startedAt.getTime()) return now
  return endedAt
}

export interface ProposePlanChangeInput extends IdempotentServiceInput {
  planId: string
  reason: string
  summary?: string
  diff?: unknown
  changes?: unknown
  createdBy?: string
  createdByChannel?: string
  expiresAt?: string | Date | null
}

export interface ApprovePlanChangeInput extends IdempotentServiceInput {
  planId: string
  proposalId: string
  approvedBy?: string
  approvalSource?: string
}

export interface RejectPlanChangeInput extends IdempotentServiceInput {
  planId: string
  proposalId: string
  rejectedBy?: string
  rejectionSource?: string
}

export interface RollbackPlanInput extends IdempotentServiceInput {
  planId: string
  toVersion: number
  rolledBackBy?: string
}

export interface EditPlanInput extends IdempotentServiceInput {
  /** The phone's zone, so a change of week start is dated in the person's own days. */
  timeZone?: string | null
  planId: string
  baseVersion: number
  edits: PlanEdit[]
}

export interface GetPlanChangeProposalInput extends AuthenticatedServiceInput {
  proposalId: string
}

type ExerciseLogSetStatus = 'done' | 'skipped' | 'adjusted'

interface ExerciseLogSet {
  status: ExerciseLogSetStatus
  reps: number
  weightKg: number
  loggedAt: string
  rir?: number
  corrections?: Array<{
    correctedAt: string
    correctedBy: string
    correctionSource: string
    reason?: string
    previous: Record<string, unknown>
  }>
}

type ExtraSetKind = 'warmup' | 'drop'

interface ExtraSet {
  kind: ExtraSetKind
  reps: number
  weightKg: number
  loggedAt: string
}

interface ExerciseLog {
  exerciseId: string
  /**
   * The plan row (sessionExerciseId) these sets belong to. Set when a session lists the same
   * exercise more than once (e.g. heavy and back-off bench), so each row keeps its own sets.
   * Older logs have none and match by exerciseId alone.
   */
  slot?: string
  sets: ExerciseLogSet[]
  /** Warm-ups and drop sets, in the order logged. Kept apart so set numbers and progression only see working sets. */
  extraSets?: ExtraSet[]
  feeling?: 'EASY' | 'RIGHT' | 'HARD'
}

interface MoveSessionChange {
  type: 'move_session'
  from: { dayIndex: number }
  to: { dayIndex: number }
}

const MAX_SET_NUMBER = 20
const VALID_SET_STATUSES = new Set<ExerciseLogSetStatus>(['done', 'skipped', 'adjusted'])

const MUTATING_TOOL_METADATA = {
  'workout.start': {
    toolName: 'tools.workouts.start',
    capability: 'workout:start',
  },
  'workout.log_set': {
    toolName: 'tools.workouts.log_set',
    capability: 'workout:log',
  },
  'workout.correct_set': {
    toolName: 'tools.workouts.correct_set',
    capability: 'workout:correct',
  },
  'workout.complete': {
    toolName: 'tools.workouts.complete',
    capability: 'workout:complete',
  },
  'workout.remove_set': {
    toolName: 'tools.workouts.remove_set',
    capability: 'workout:correct',
  },
  'workout.log_extra_set': {
    toolName: 'tools.workouts.log_extra_set',
    capability: 'workout:log',
  },
  'workout.remove_extra_set': {
    toolName: 'tools.workouts.remove_extra_set',
    capability: 'workout:correct',
  },
  'workout.discard': {
    toolName: 'tools.workouts.discard',
    capability: 'workout:discard',
  },
  'plan_change.propose': {
    toolName: 'tools.plan_changes.propose',
    capability: 'plan:propose_change',
  },
  'plan_change.approve': {
    toolName: 'tools.plan_changes.approve',
    capability: 'plan:approve_change',
  },
  'plan_change.reject': {
    toolName: 'tools.plan_changes.reject',
    capability: 'plan:reject_change',
  },
  'plan.rollback': {
    toolName: 'tools.plans.rollback',
    capability: 'plan:rollback',
  },
  'plan.edit': {
    toolName: 'plans.edit',
    capability: 'plan:edit',
  },
} as const

type MutationOperation = keyof typeof MUTATING_TOOL_METADATA

/** `timeZone` is the person's IANA zone (X-Timezone header), so "today" is their day, not the server's. */
export async function getToolContext(input: AuthenticatedServiceInput & { timeZone?: string | null }) {
  const user = await getAuthenticatedUser(input.authId)

  const activePlan = await prisma.plan.findFirst({
    where: { userId: user.id, isActive: true },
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

  const recentWorkouts = await prisma.workoutLog.findMany({
    where: { userId: user.id },
    orderBy: { startedAt: 'desc' },
    take: 10,
    include: { session: true },
  })

  const pendingPlanChanges = await prisma.planChangeProposal.findMany({
    where: { userId: user.id, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  })

  const activeWorkout = await prisma.workoutLog.findFirst({
    where: { userId: user.id, completedAt: null },
    orderBy: { startedAt: 'desc' },
    include: {
      session: {
        include: {
          exercises: {
            orderBy: { order: 'asc' },
            include: { exercise: true },
          },
        },
      },
    },
  })

  if (activePlan) activePlan.currentWeek = await currentPlanWeek(activePlan, input.timeZone ?? null)

  return {
    user: {
      id: user.id,
      displayWeightUnit: user.displayWeightUnit,
      constraints: {
        experienceLevel: user.experienceLevel,
        trainingLocation: user.trainingLocation,
        preferredDays: user.preferredDays,
        equipment: user.equipment,
        healthContext: user.healthContext,
      },
    },
    activePlan,
    nextSession: activePlan ? nextSessionFor({ ...activePlan, weekMoves: parseWeekChanges(activePlan.weekMoves) }, recentWorkouts, input.timeZone ?? null) : null,
    recentWorkouts,
    activeWorkout,
    pendingPlanChanges: pendingPlanChanges.map((proposal) => ({
      ...proposal,
      isExpired: isExpired(proposal),
      isStale: activePlan?.id === proposal.planId
        ? activePlan.currentVersion !== proposal.fromVersion
        : false,
    })),
  }
}

export async function recommendToday(input: RecommendTodayInput): Promise<Recommendation> {
  const user = await getAuthenticatedUser(input.authId)
  return getRecommendation({
    userId: user.id,
    timeAvailable: input.timeAvailable,
    energyLevel: input.energyLevel,
  })
}

export async function startWorkout(input: StartWorkoutInput) {
  const user = await getAuthenticatedUser(input.authId)
  const started = await runStartWorkout(user, input)
  // A replayed start can point at a workout that was discarded or already finished, for
  // example when the same session is started again later that day. Logging into it would
  // fail, so start a fresh workout instead.
  const open = await prisma.workoutLog.findFirst({
    where: { id: started.workoutId, userId: user.id, completedAt: null },
    select: { id: true },
  })
  if (open) return started
  await prisma.idempotencyRecord.deleteMany({
    where: { userId: user.id, key: requiredIdempotencyKey(input.idempotencyKey) },
  })
  return runStartWorkout(user, input)
}

function withoutStart({ startedAt: _ignored, timeZone: _zone, ...rest }: StartWorkoutInput) {
  return rest
}

/** A client-given start time, only if it is a real time in the last 24 hours (never the future). */
export function recoveredStart(value: string | undefined, now: Date = new Date()): Date | null {
  if (!value) return null
  const t = new Date(value)
  if (Number.isNaN(t.getTime())) return null
  if (t.getTime() > now.getTime() || now.getTime() - t.getTime() > 24 * 3_600_000) return null
  return t
}

function runStartWorkout(user: Awaited<ReturnType<typeof getAuthenticatedUser>>, input: StartWorkoutInput) {
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.start',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'api'),
    // The start time and zone are hints for a workout begun offline, not part of what was asked: a phone
    // that retries the same start with it must get the same workout, not a key conflict.
    request: idempotencyRequest(withoutStart(input)),
    userVisibleExplanation: 'Started a workout from the active plan.',
    mutate: async (tx) => {
      const session = await resolveOwnedSessionForWorkout(user.id, input, tx)

      // One workout open at a time. An open one with sets logged is never left behind: the same
      // session picks it up again (another phone, another day), any other session is refused so
      // the app can ask what to do with it. Open ones with nothing logged are ghosts: removed.
      const open = await tx.workoutLog.findMany({
        where: { userId: user.id, completedAt: null },
        orderBy: { startedAt: 'desc' },
        select: { id: true, planId: true, sessionId: true, startedAt: true, exerciseLogs: true, session: { select: { name: true } } },
      })
      const logged = (w: (typeof open)[number]) =>
        normalizeExerciseLogs(w.exerciseLogs).reduce((n, l) => n + (l.sets ?? []).filter(Boolean).length + (l.extraSets ?? []).length, 0)
      const live = open.filter((w) => logged(w) > 0)
      const ghosts = open.filter((w) => logged(w) === 0)
      if (ghosts.length) await tx.workoutLog.deleteMany({ where: { id: { in: ghosts.map((w) => w.id) } } })
      const same = live.find((w) => w.sessionId === session.id)
      if (same) {
        const workout = await tx.workoutLog.findUniqueOrThrow({ where: { id: same.id } })
        return {
          result: { workoutId: workout.id, workout, resumed: true, message: 'Picking up where you left off.' },
          resultSummary: { workoutId: same.id, planId: same.planId, sessionId: same.sessionId, resumed: true },
          afterRef: { workoutId: same.id, planId: same.planId, sessionId: same.sessionId },
        }
      }
      if (live.length) {
        const other = live[0]
        throw new ServiceError('WORKOUT_IN_PROGRESS', `${other.session.name} is still in progress. Finish or discard it first.`, 409, {
          workoutId: other.id,
          sessionId: other.sessionId,
          sessionName: other.session.name,
          startedAt: other.startedAt.toISOString(),
          sets: logged(other),
        })
      }

      const workout = await tx.workoutLog.create({
        data: {
          userId: user.id,
          planId: session.planId,
          sessionId: session.id,
          startedAt: recoveredStart(input.startedAt) ?? new Date(),
          timeZone: readTimeZone(input.timeZone),
          energyLevel: input.energyLevel,
          timeAvailable: input.timeAvailable,
          displayWeightUnitAtStart: user.displayWeightUnit,
          exerciseLogs: [],
        },
      })

      return {
        result: {
          workoutId: workout.id,
          workout,
          resumed: false,
          message: "Let's do it.",
        },
        resultSummary: {
          workoutId: workout.id,
          planId: workout.planId,
          sessionId: workout.sessionId,
        },
        afterRef: {
          workoutId: workout.id,
          planId: workout.planId,
          sessionId: workout.sessionId,
        },
      }
    },
  })
}

export async function logSet(input: LogSetInput) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.log_set',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Logged a workout set.',
    mutate: async (tx) => {
      const { workout, exerciseLogs } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)
      const set = buildSetFromInput(input, workout.displayWeightUnitAtStart)
      set.loggedAt = setTime(input.loggedAt, workout.startedAt)
      const exerciseLog = getOrCreateExerciseLog(exerciseLogs, input.exerciseId, input.slot)
      const previous = exerciseLog.sets[input.setNumber - 1]
      placeSet(exerciseLog.sets, input.setNumber, set)

      await tx.workoutLog.update({
        where: { id: input.workoutId },
        data: { exerciseLogs: exerciseLogs as unknown as Prisma.InputJsonValue },
      })

      return {
        result: { success: true, set },
        resultSummary: {
          workoutId: input.workoutId,
          exerciseId: input.exerciseId,
          setNumber: input.setNumber,
          status: set.status,
          reps: set.reps,
          weightKg: set.weightKg,
        },
        beforeRef: previous
          ? {
              workoutId: input.workoutId,
              exerciseId: input.exerciseId,
              setNumber: input.setNumber,
              previous: stripCorrections(previous),
            }
          : null,
        afterRef: {
          workoutId: input.workoutId,
          exerciseId: input.exerciseId,
          setNumber: input.setNumber,
        },
      }
    },
  })
}

/**
 * Takes back the most recent set of an exercise in a workout that is still going, e.g. one
 * logged by mistake. Only the last set can be removed, so set numbers stay in order.
 */
export async function removeSet(input: RemoveSetInput) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.remove_set',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'app'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Removed a logged set.',
    mutate: async (tx) => {
      const { workout, exerciseLogs } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)
      if (workout.completedAt) throw new ServiceError('VALIDATION_FAILED', 'That workout is finished; correct the set instead.', 400)
      const log = findExerciseLog(exerciseLogs, input.exerciseId, input.slot)
      const last = log?.sets.length ?? 0
      if (!log || last === 0 || input.setNumber !== last) {
        throw new ServiceError('VALIDATION_FAILED', 'Only the last logged set of an exercise can be removed.', 400, {
          exerciseId: input.exerciseId,
          setNumber: input.setNumber,
          lastSet: last,
        })
      }
      const removed = log.sets.pop()
      await tx.workoutLog.update({ where: { id: workout.id }, data: { exerciseLogs: exerciseLogs as unknown as Prisma.InputJsonValue } })
      return {
        result: { success: true },
        resultSummary: { workoutId: workout.id, exerciseId: input.exerciseId, setNumber: input.setNumber, removed: true },
        beforeRef: { workoutId: workout.id, exerciseId: input.exerciseId, setNumber: input.setNumber, set: removed ? stripCorrections(removed) : null },
        afterRef: { workoutId: workout.id, exerciseId: input.exerciseId, setsLeft: log.sets.length },
      }
    },
  })
}

const MAX_EXTRA_SETS = 20

/** Logs a warm-up or drop set on an unfinished workout. It never changes the working sets. */
export async function logExtraSet(input: LogExtraSetInput) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.log_extra_set',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'app'),
    request: idempotencyRequest(input),
    userVisibleExplanation: input.kind === 'warmup' ? 'Logged a warm-up set.' : 'Logged a drop set.',
    mutate: async (tx) => {
      if (input.kind !== 'warmup' && input.kind !== 'drop') {
        throw new ServiceError('VALIDATION_FAILED', 'kind must be warmup or drop.', 400, { field: 'kind' })
      }
      const { workout, exerciseLogs } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)
      if (workout.completedAt) throw new ServiceError('VALIDATION_FAILED', 'That workout is finished.', 400)
      const log = getOrCreateExerciseLog(exerciseLogs, input.exerciseId, input.slot)
      if (input.kind === 'drop' && log.sets.length === 0) {
        throw new ServiceError('VALIDATION_FAILED', 'A drop set follows a working set; log one first.', 400)
      }
      const extras = (log.extraSets ??= [])
      if (extras.length >= MAX_EXTRA_SETS) throw new ServiceError('VALIDATION_FAILED', `At most ${MAX_EXTRA_SETS} warm-up and drop sets per exercise.`, 400)
      const built = buildSetFromInput({ ...input, setNumber: 1, status: 'done' }, workout.displayWeightUnitAtStart)
      const set: ExtraSet = { kind: input.kind, reps: built.reps, weightKg: built.weightKg, loggedAt: setTime(input.loggedAt, workout.startedAt) }
      extras.push(set)
      await tx.workoutLog.update({ where: { id: workout.id }, data: { exerciseLogs: exerciseLogs as unknown as Prisma.InputJsonValue } })
      return {
        result: { success: true, set },
        resultSummary: { workoutId: workout.id, exerciseId: input.exerciseId, kind: set.kind, reps: set.reps, weightKg: set.weightKg },
        afterRef: { workoutId: workout.id, exerciseId: input.exerciseId, extraSets: extras.length },
      }
    },
  })
}

/** Takes back the most recent warm-up or drop set of an exercise in an unfinished workout. */
export async function removeExtraSet(input: IdempotentServiceInput & { workoutId: string; exerciseId: string; slot?: string }) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.remove_extra_set',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'app'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Removed a warm-up or drop set.',
    mutate: async (tx) => {
      const { workout, exerciseLogs } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)
      if (workout.completedAt) throw new ServiceError('VALIDATION_FAILED', 'That workout is finished.', 400)
      const log = findExerciseLog(exerciseLogs, input.exerciseId, input.slot)
      const removed = log?.extraSets?.pop()
      if (!removed) throw new ServiceError('VALIDATION_FAILED', 'There is no warm-up or drop set to remove.', 400)
      await tx.workoutLog.update({ where: { id: workout.id }, data: { exerciseLogs: exerciseLogs as unknown as Prisma.InputJsonValue } })
      return {
        result: { success: true },
        resultSummary: { workoutId: workout.id, exerciseId: input.exerciseId, removed: removed.kind },
        beforeRef: { workoutId: workout.id, exerciseId: input.exerciseId, set: removed },
        afterRef: { workoutId: workout.id, exerciseId: input.exerciseId, extraSets: log!.extraSets!.length },
      }
    },
  })
}

/** Deletes an unfinished workout, or a finished one when `finished` is set (the person deleting it from their history). */
export async function discardWorkout(input: IdempotentServiceInput & { workoutId: string; finished?: boolean }) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.discard',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'app'),
    request: idempotencyRequest(input),
    userVisibleExplanation: input.finished ? 'Deleted a finished workout from history.' : 'Discarded an unfinished workout.',
    mutate: async (tx) => {
      const { workout, exerciseLogs } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)
      if (workout.completedAt && !input.finished) throw new ServiceError('VALIDATION_FAILED', 'Finished workouts are kept in your history.', 400)
      await tx.workoutLog.delete({ where: { id: workout.id } })
      return {
        result: { success: true },
        resultSummary: { workoutId: workout.id, discarded: true, sets: exerciseLogs.reduce((n, l) => n + l.sets.length, 0) },
        beforeRef: { workoutId: workout.id, sessionId: workout.sessionId, startedAt: workout.startedAt, completedAt: workout.completedAt, feeling: workout.feeling, exerciseLogs },
        afterRef: { workoutId: workout.id, discarded: true },
      }
    },
  })
}

export async function correctSet(input: CorrectSetInput) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.correct_set',
    actor: stringOrDefault(input.correctedBy ?? input.actor, 'user'),
    channel: stringOrDefault(input.correctionSource ?? input.channel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Corrected a previously logged workout set.',
    mutate: async (tx) => {
      const { workout, exerciseLogs } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)
      const exerciseLog = findExerciseLog(exerciseLogs, input.exerciseId, input.slot)
      const previous = exerciseLog?.sets[input.setNumber - 1]

      if (!exerciseLog || !previous) {
        throw new ServiceError('NOT_FOUND', 'Logged set not found.', 404, {
          workoutId: input.workoutId,
          exerciseId: input.exerciseId,
          setNumber: input.setNumber,
        })
      }

      // A correction that doesn't mention effort keeps the effort logged with the set.
      const keepRir = input.rir === undefined && previous.rir !== undefined && input.status !== 'skipped' ? { rir: previous.rir } : {}
      const next = buildSetFromInput({ ...input, ...keepRir }, workout.displayWeightUnitAtStart)
      const priorCorrections = Array.isArray(previous.corrections) ? previous.corrections : []
      next.corrections = [
        ...priorCorrections,
        {
          correctedAt: new Date().toISOString(),
          correctedBy: stringOrDefault(input.correctedBy, 'user'),
          correctionSource: stringOrDefault(input.correctionSource, 'api'),
          reason: optionalString(input.reason),
          previous: stripCorrections(previous),
        },
      ]

      exerciseLog.sets[input.setNumber - 1] = next

      await tx.workoutLog.update({
        where: { id: input.workoutId },
        data: { exerciseLogs: exerciseLogs as unknown as Prisma.InputJsonValue },
      })

      const originalLoggedItemRef = {
        workoutId: input.workoutId,
        exerciseId: input.exerciseId,
        setNumber: input.setNumber,
        loggedAt: previous.loggedAt,
      }

      return {
        result: { success: true, set: next },
        resultSummary: {
          workoutId: input.workoutId,
          exerciseId: input.exerciseId,
          setNumber: input.setNumber,
          status: next.status,
          reps: next.reps,
          weightKg: next.weightKg,
          corrected: true,
        },
        beforeRef: {
          ...originalLoggedItemRef,
          previous: stripCorrections(previous),
        },
        afterRef: {
          workoutId: input.workoutId,
          exerciseId: input.exerciseId,
          setNumber: input.setNumber,
        },
        correctionOf: originalLoggedItemRef,
      }
    },
  })
}

export async function completeWorkout(input: CompleteWorkoutInput) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'workout.complete',
    actor: stringOrDefault(input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Completed a workout and preserved its history.',
    mutate: async (tx) => {
      const { workout: beforeWorkout } = await getOwnedWorkoutLogs(user.id, input.workoutId, tx)

      const workout = await tx.workoutLog.update({
        where: { id: input.workoutId },
        data: {
          completedAt: completionTime(input.endedAt, beforeWorkout.startedAt, new Date()),
          feeling: input.feeling,
          notes: input.notes,
        },
        include: {
          user: {
            include: {
              workoutLogs: {
                where: { completedAt: { not: null } },
                orderBy: { completedAt: 'desc' },
                take: 30,
              },
              plans: {
                where: { isActive: true },
                take: 1,
              },
            },
          },
        },
      })

      const duration = calculateDuration(workout.startedAt, workout.completedAt!)
      const message = voice.workoutComplete({
        duration,
        history: buildCompletionVoiceHistory(workout.user.workoutLogs, workout.user.plans[0] ?? null, duration),
      })

      return {
        result: {
          success: true,
          message: message.text,
          duration,
          workout,
        },
        resultSummary: {
          workoutId: input.workoutId,
          duration,
          feeling: workout.feeling,
          completedAt: workout.completedAt?.toISOString(),
        },
        beforeRef: {
          workoutId: input.workoutId,
          completedAt: beforeWorkout.completedAt?.toISOString() ?? null,
        },
        afterRef: {
          workoutId: input.workoutId,
          completedAt: workout.completedAt?.toISOString() ?? null,
        },
      }
    },
  })
}

export async function proposePlanChange(input: ProposePlanChangeInput) {
  const user = await getAuthenticatedUser(input.authId)
  const parsed = parseProposalInput(input)

  return runIdempotentMutation({
    user,
    input,
    operation: 'plan_change.propose',
    actor: stringOrDefault(parsed.createdBy, 'user'),
    channel: stringOrDefault(parsed.createdByChannel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Created a pending plan-change proposal for review.',
    mutate: async (tx) => {
      const plan = await tx.plan.findFirst({
        where: {
          id: input.planId,
          userId: user.id,
          isActive: true,
        },
        select: {
          id: true,
          userId: true,
          currentVersion: true,
        },
      })

      if (!plan) {
        throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
      }

      const proposal = await tx.planChangeProposal.create({
        data: {
          planId: plan.id,
          userId: plan.userId,
          reason: parsed.reason,
          summary: parsed.summary,
          diff: parsed.diff,
          fromVersion: plan.currentVersion,
          createdBy: parsed.createdBy,
          createdByChannel: parsed.createdByChannel,
          expiresAt: parsed.expiresAt,
        },
      })

      return {
        result: proposal,
        resultSummary: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: proposal.status,
          fromVersion: proposal.fromVersion,
        },
        afterRef: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: proposal.status,
        },
      }
    },
  })
}

export async function getPlanChangeProposal(input: GetPlanChangeProposalInput) {
  const user = await getAuthenticatedUser(input.authId)

  if (!input.proposalId || typeof input.proposalId !== 'string') {
    throw new ServiceError('VALIDATION_FAILED', 'proposalId is required.', 400, {
      field: 'proposalId',
    })
  }

  const proposal = await prisma.planChangeProposal.findFirst({
    where: {
      id: input.proposalId,
      userId: user.id,
    },
    include: {
      plan: {
        select: {
          id: true,
          currentVersion: true,
        },
      },
    },
  })

  if (!proposal) {
    throw new ServiceError('NOT_FOUND', 'Proposal not found.', 404)
  }

  return {
    ...proposal,
    isExpired: isExpired(proposal),
    isStale: proposal.plan.currentVersion !== proposal.fromVersion,
  }
}

export async function approvePlanChange(input: ApprovePlanChangeInput) {
  const user = await getAuthenticatedUser(input.authId)
  return runIdempotentMutation({
    user,
    input,
    operation: 'plan_change.approve',
    actor: stringOrDefault(input.approvedBy ?? input.actor, 'user'),
    channel: stringOrDefault(input.approvalSource ?? input.channel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Approved and applied a stored plan-change proposal.',
    mutate: async (tx) => {
      const proposal = await tx.planChangeProposal.findFirst({
        where: {
          id: input.proposalId,
          planId: input.planId,
          userId: user.id,
        },
        include: {
          plan: {
            select: {
              id: true,
              userId: true,
              currentVersion: true,
            },
          },
        },
      })

      if (!proposal) {
        throw new ServiceError('NOT_FOUND', 'Proposal not found.', 404)
      }

      if (isExpired(proposal)) {
        await tx.planChangeProposal.update({
          where: { id: proposal.id },
          data: { status: 'EXPIRED', expiredAt: new Date() },
        })
        throw new ServiceError('EXPIRED_PROPOSAL', 'This proposal has expired and cannot be approved.', 409, {
          proposalId: proposal.id,
        })
      }

      assertProposalCanMutate(proposal, 'approved')
      const editsDiff = readPlanEditsDiff(proposal.diff)
      let nextVersion: number

      if (editsDiff) {
        nextVersion = await applyEditsInTransaction(tx, {
          planId: proposal.planId,
          baseVersion: proposal.fromVersion,
          edits: editsDiff.edits,
          changedBy: stringOrDefault(input.approvedBy, 'user'),
          changeReason: proposal.summary,
        })
      } else {
        const changes = parseSupportedPlanChanges(proposal.diff)

        for (const change of changes) {
          await applyPlanChange(tx, proposal.planId, change)
        }

        nextVersion = proposal.plan.currentVersion + 1
        await tx.plan.update({
          where: { id: proposal.planId },
          data: { currentVersion: nextVersion },
        })

        const planSnapshot = await getPlanSnapshot(tx, proposal.planId)
        await tx.planVersion.create({
          data: {
            planId: proposal.planId,
            versionNumber: nextVersion,
            snapshot: jsonClone(planSnapshot),
            changeReason: proposal.summary,
            changedBy: stringOrDefault(input.approvedBy, 'user'),
          },
        })
      }

      const approved = await tx.planChangeProposal.update({
        where: { id: proposal.id },
        data: {
          status: 'APPROVED',
          approvedBy: stringOrDefault(input.approvedBy, 'user'),
          approvalSource: stringOrDefault(input.approvalSource, 'api'),
          approvedAt: new Date(),
        },
      })

      return {
        result: approved,
        resultSummary: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: approved.status,
          fromVersion: proposal.fromVersion,
          newVersion: nextVersion,
        },
        beforeRef: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: proposal.status,
          planVersion: proposal.plan.currentVersion,
        },
        afterRef: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: approved.status,
          planVersion: nextVersion,
        },
      }
    },
  })
}

export async function rejectPlanChange(input: RejectPlanChangeInput) {
  const user = await getAuthenticatedUser(input.authId)
  const result = await rejectPlanChangeFor(user, input)
  // A rejected proposal may have been the only thing using a custom exercise Claude added.
  await sweepUnusedClaudeExercises(user.id).catch(() => 0)
  return result
}

async function rejectPlanChangeFor(user: Awaited<ReturnType<typeof getAuthenticatedUser>>, input: RejectPlanChangeInput) {
  return runIdempotentMutation({
    user,
    input,
    operation: 'plan_change.reject',
    actor: stringOrDefault(input.rejectedBy ?? input.actor, 'user'),
    channel: stringOrDefault(input.rejectionSource ?? input.channel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: 'Rejected a pending plan-change proposal.',
    mutate: async (tx) => {
      const proposal = await tx.planChangeProposal.findFirst({
        where: {
          id: input.proposalId,
          planId: input.planId,
          userId: user.id,
        },
      })

      if (!proposal) {
        throw new ServiceError('NOT_FOUND', 'Proposal not found.', 404)
      }

      if (isExpired(proposal)) {
        await tx.planChangeProposal.update({
          where: { id: proposal.id },
          data: { status: 'EXPIRED', expiredAt: new Date() },
        })
        throw new ServiceError('EXPIRED_PROPOSAL', 'This proposal has expired and cannot be rejected.', 409, {
          proposalId: proposal.id,
        })
      }

      if (proposal.status !== 'PENDING') {
        throw new ServiceError('VALIDATION_FAILED', 'Only pending proposals can be rejected.', 400, {
          proposalId: proposal.id,
          status: proposal.status,
        })
      }

      const rejected = await tx.planChangeProposal.update({
        where: { id: proposal.id },
        data: {
          status: 'REJECTED',
          rejectedBy: stringOrDefault(input.rejectedBy, 'user'),
          rejectionSource: stringOrDefault(input.rejectionSource, 'api'),
          rejectedAt: new Date(),
        },
      })

      return {
        result: rejected,
        resultSummary: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: rejected.status,
        },
        beforeRef: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: proposal.status,
        },
        afterRef: {
          proposalId: proposal.id,
          planId: proposal.planId,
          status: rejected.status,
        },
      }
    },
  })
}

export async function rollbackPlan(input: RollbackPlanInput) {
  const user = await getAuthenticatedUser(input.authId)

  if (!Number.isInteger(input.toVersion) || input.toVersion < 1) {
    throw new ServiceError('VALIDATION_FAILED', 'toVersion must be a positive integer.', 400, {
      field: 'toVersion',
    })
  }

  return runIdempotentMutation({
    user,
    input,
    operation: 'plan.rollback',
    actor: stringOrDefault(input.rolledBackBy ?? input.actor, 'user'),
    channel: stringOrDefault(input.channel, 'api'),
    request: idempotencyRequest(input),
    userVisibleExplanation: `Rolled the plan back to version ${input.toVersion}.`,
    mutate: async (tx) => {
      const version = await tx.planVersion.findFirst({
        where: {
          planId: input.planId,
          versionNumber: input.toVersion,
          plan: { userId: user.id },
        },
      })

      if (!version) {
        throw new ServiceError('NOT_FOUND', 'Version not found.', 404)
      }

      const plan = await tx.plan.findFirst({
        where: { id: input.planId, userId: user.id },
        select: { id: true, currentVersion: true, weekStartsOn: true },
      })

      if (!plan) {
        throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
      }

      const snapshot = parsePlanSnapshot(version.snapshot)
      const nextVersion = plan.currentVersion + 1

      const restoredStart = snapshot.weekStartsOn ?? plan.weekStartsOn ?? 0
      const anchor = restoredStart !== (plan.weekStartsOn ?? 0) ? await weekAnchorAt(tx, input.planId, restoredStart, null) : null
      await restorePlanSnapshot(tx, input.planId, snapshot, nextVersion)
      if (anchor) await tx.plan.update({ where: { id: input.planId }, data: { weekAnchor: anchor as unknown as Prisma.InputJsonValue } })

      const restoredSnapshot = await getPlanSnapshot(tx, input.planId)
      await tx.planVersion.create({
        data: {
          planId: input.planId,
          versionNumber: nextVersion,
          snapshot: jsonClone(restoredSnapshot),
          changeReason: `Rollback to version ${input.toVersion}`,
          changedBy: stringOrDefault(input.rolledBackBy, 'user'),
        },
      })

      const message = voice.generate('plan_rollback', {
        placeholders: { versionNumber: input.toVersion },
      })

      return {
        result: {
          success: true,
          message: message.text,
          restoredFromVersion: input.toVersion,
          currentVersion: nextVersion,
        },
        resultSummary: {
          planId: input.planId,
          restoredFromVersion: input.toVersion,
          previousVersion: plan.currentVersion,
          currentVersion: nextVersion,
        },
        beforeRef: {
          planId: input.planId,
          currentVersion: plan.currentVersion,
        },
        afterRef: {
          planId: input.planId,
          currentVersion: nextVersion,
          restoredFromVersion: input.toVersion,
        },
      }
    },
  })
}

/**
 * A person's own edits to their plan (rename, schedule, exercises). Applied with the same
 * pure function the phone uses, saved through the snapshot restore path, and recorded as
 * a new plan version so it can be rolled back.
 */
export async function editPlan(input: EditPlanInput) {
  const user = await getAuthenticatedUser(input.authId)

  return runIdempotentMutation({
    user,
    input,
    operation: 'plan.edit',
    actor: 'user',
    channel: stringOrDefault(input.channel, 'app'),
    // The zone only dates the change; a retry from another zone is still the same edit.
    request: idempotencyRequest({ ...input, timeZone: undefined }),
    userVisibleExplanation: `Edited the plan (${input.edits.length} change${input.edits.length === 1 ? '' : 's'}).`,
    mutate: async (tx) => {
      const current = await tx.plan.findFirst({ where: { id: input.planId, userId: user.id, deletedAt: null }, select: { id: true } })
      if (!current) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)

      const nextVersion = await applyEditsInTransaction(tx, {
        planId: input.planId,
        baseVersion: input.baseVersion,
        edits: input.edits,
        changedBy: 'user',
        changeReason: describeEdits(input.edits),
        timeZone: input.timeZone ?? null,
      })
      const saved = await getPlanSnapshot(tx, input.planId)
      // The stored week is only where the plan began; the phone shows the one counted now, which a
      // change of week start must not set back.
      if (saved) saved.currentWeek = await currentPlanWeek(saved, input.timeZone ?? null, new Date(), tx)

      return {
        result: saved,
        resultSummary: { planId: input.planId, fromVersion: nextVersion - 1, newVersion: nextVersion, edits: input.edits.length },
        beforeRef: { planId: input.planId, planVersion: nextVersion - 1 },
        afterRef: { planId: input.planId, planVersion: nextVersion },
      }
    },
  })
}

export interface ApplyPlanEditsAsInput extends IdempotentServiceInput {
  planId: string
  baseVersion: number
  edits: PlanEdit[]
  reason: string

  source: string

  onApplied?: (tx: Prisma.TransactionClient, info: { planName: string; fromVersion: number; toVersion: number; lines: string[] }) => Promise<void>
}

/**
 * Edits saved directly by a connected app the person allowed to edit. Same checks and
 * version history as the person's own edits, so each change can be rolled back.
 */
export async function applyPlanEditsAs(input: ApplyPlanEditsAsInput) {
  const user = await getAuthenticatedUser(input.authId)
  const reason = input.reason.trim()
  if (!reason) throw new ServiceError('VALIDATION_FAILED', 'reason is required.', 400, { field: 'reason' })

  const { onApplied, ...plain } = input
  return runIdempotentMutation<{ planName: string; fromVersion: number; toVersion: number; lines: string[] }>({
    user,
    input: plain,
    operation: 'plan.edit',
    actor: input.source,
    channel: input.source,
    request: idempotencyRequest(plain),
    userVisibleExplanation: `${input.source} edited the plan (${input.edits.length} change${input.edits.length === 1 ? '' : 's'}).`,
    mutate: async (tx) => {
      const owned = await tx.plan.findFirst({ where: { id: input.planId, userId: user.id, deletedAt: null }, select: { id: true } })
      if (!owned) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
      const stored = await getPlanSnapshot(tx, input.planId)
      if (!stored) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
      if (stored.currentVersion !== input.baseVersion) {
        throw new ServiceError(
          'STALE_PLAN_VERSION',
          `The plan is now at version ${stored.currentVersion}. Read it again and rebuild the edits.`,
          409,
          { baseVersion: input.baseVersion, currentVersion: stored.currentVersion },
          true
        )
      }
      const swappedIn = input.edits.flatMap((e) => (e.type === 'exercise.add' || e.type === 'exercise.swap' ? [e.exerciseId] : []))
      const libraryNames = new Map(
        swappedIn.length
          ? (await tx.exercise.findMany({ where: { id: { in: swappedIn } }, select: { id: true, name: true } })).map((e) => [e.id, e.name])
          : []
      )
      const lines = describePlanEditLines(stored, input.edits, libraryNames)
      const toVersion = await applyEditsInTransaction(tx, {
        planId: input.planId,
        baseVersion: input.baseVersion,
        edits: input.edits,
        changedBy: input.source,
        changeReason: reason,
      })
      const info = { planName: stored.name, fromVersion: toVersion - 1, toVersion, lines }
      await onApplied?.(tx, info)
      return {
        result: info,
        resultSummary: { planId: input.planId, fromVersion: toVersion - 1, newVersion: toVersion, edits: input.edits.length },
        beforeRef: { planId: input.planId, planVersion: toVersion - 1 },
        afterRef: { planId: input.planId, planVersion: toVersion },
      }
    },
  })
}

async function applyEditsInTransaction(
  tx: Prisma.TransactionClient,
  options: { planId: string; baseVersion: number; edits: PlanEdit[]; changedBy: string; changeReason: string; timeZone?: string | null }
): Promise<number> {
  const stored = await getPlanSnapshot(tx, options.planId)
  if (!stored) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  if (stored.currentVersion !== options.baseVersion) {
    throw new ServiceError(
      'STALE_PLAN_VERSION',
      'Your plan changed on another device. Refresh and try again.',
      409,
      { baseVersion: options.baseVersion, currentVersion: stored.currentVersion },
      true
    )
  }

  const result = await dryRunPlanEdits(tx, stored, options.edits)
  if (!result.ok) throw new ServiceError('VALIDATION_FAILED', result.error, 400)

  const nextVersion = stored.currentVersion + 1
  const anchor = (result.plan.weekStartsOn ?? 0) !== (stored.weekStartsOn ?? 0) ? await weekAnchorAt(tx, options.planId, result.plan.weekStartsOn ?? 0, options.timeZone ?? null) : null
  await restorePlanSnapshot(tx, options.planId, result.plan, nextVersion)
  if (anchor) await tx.plan.update({ where: { id: options.planId }, data: { weekAnchor: anchor as unknown as Prisma.InputJsonValue } })
  const saved = await getPlanSnapshot(tx, options.planId)
  await tx.planVersion.create({
    data: {
      planId: options.planId,
      versionNumber: nextVersion,
      snapshot: jsonClone(saved),
      changeReason: options.changeReason,
      changedBy: options.changedBy,
    },
  })
  return nextVersion
}

type StoredPlan = NonNullable<Awaited<ReturnType<typeof getPlanSnapshot>>>

/** Runs edits against a stored plan without saving anything. Unknown library exercises fail. */
async function dryRunPlanEdits(db: Prisma.TransactionClient | typeof prisma, stored: StoredPlan, edits: PlanEdit[]) {
  const libraryIds = edits.flatMap((e) => (e.type === 'exercise.add' || e.type === 'exercise.swap' ? [e.exerciseId] : []))
  const known = new Set(
    libraryIds.length
      ? (await db.exercise.findMany({ where: { id: { in: libraryIds } }, select: { id: true } })).map((e) => e.id)
      : []
  )
  const snapshot = parsePlanSnapshot(jsonClone(stored) as Prisma.JsonValue)
  return applyPlanEdits(snapshot, edits, {
    makeId: () => randomUUID(),
    exerciseFields: (exerciseId) => (known.has(exerciseId) ? {} : null),
  })
}

export const PLAN_EDITS_DIFF_KIND = 'plan_edits'

/** What a plan-edit proposal stores: the edits to apply, and a plain line per edit for the app. */
export interface PlanEditsDiff {
  kind: typeof PLAN_EDITS_DIFF_KIND
  edits: PlanEdit[]
  lines: string[]
}

function readPlanEditsDiff(diff: Prisma.JsonValue): PlanEditsDiff | null {
  if (!isRecord(diff) || diff.kind !== PLAN_EDITS_DIFF_KIND || !Array.isArray(diff.edits)) return null
  return {
    kind: PLAN_EDITS_DIFF_KIND,
    edits: diff.edits as unknown as PlanEdit[],
    lines: Array.isArray(diff.lines) ? diff.lines.filter((l): l is string => typeof l === 'string') : [],
  }
}

export interface ProposePlanEditsInput extends IdempotentServiceInput {
  planId: string
  baseVersion: number
  edits: PlanEdit[]
  reason: string

  source: string

  maxPending: number
  expiresInHours: number
}

/**
 * Stores plan edits as a pending proposal the person approves in the app. The edits are
 * checked against the plan first, so a proposal that could never apply is refused here.
 */
export async function proposePlanEdits(input: ProposePlanEditsInput) {
  const user = await getAuthenticatedUser(input.authId)
  const reason = input.reason.trim()
  if (!reason) throw new ServiceError('VALIDATION_FAILED', 'reason is required.', 400, { field: 'reason' })

  return runIdempotentMutation({
    user,
    input,
    operation: 'plan_change.propose',
    actor: input.source,
    channel: input.source,
    request: idempotencyRequest(input),
    userVisibleExplanation: `Sent ${input.edits.length} plan change${input.edits.length === 1 ? '' : 's'} for you to approve.`,
    mutate: async (tx) => {
      const owned = await tx.plan.findFirst({ where: { id: input.planId, userId: user.id, deletedAt: null }, select: { id: true } })
      if (!owned) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
      const stored = await getPlanSnapshot(tx, input.planId)
      if (!stored) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
      if (stored.currentVersion !== input.baseVersion) {
        throw new ServiceError(
          'STALE_PLAN_VERSION',
          `The plan is now at version ${stored.currentVersion}. Read it again and rebuild the edits.`,
          409,
          { baseVersion: input.baseVersion, currentVersion: stored.currentVersion },
          true
        )
      }

      const dry = await dryRunPlanEdits(tx, stored, input.edits)
      if (!dry.ok) throw new ServiceError('VALIDATION_FAILED', dry.error, 400)

      const swappedIn = input.edits.flatMap((e) => (e.type === 'exercise.add' || e.type === 'exercise.swap' ? [e.exerciseId] : []))
      const libraryNames = new Map(
        swappedIn.length
          ? (await tx.exercise.findMany({ where: { id: { in: swappedIn } }, select: { id: true, name: true } })).map((e) => [e.id, e.name])
          : []
      )
      const lines = describePlanEditLines(stored, input.edits, libraryNames)

      const pending = await tx.planChangeProposal.findMany({
        where: { userId: user.id, status: 'PENDING', createdByChannel: input.source },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
      const replaced = pending.slice(Math.max(0, input.maxPending - 1)).map((p) => p.id)
      if (replaced.length) {
        await tx.planChangeProposal.updateMany({
          where: { id: { in: replaced } },
          data: { status: 'EXPIRED', expiredAt: new Date() },
        })
      }

      const diff: PlanEditsDiff = { kind: PLAN_EDITS_DIFF_KIND, edits: input.edits, lines }
      const proposal = await tx.planChangeProposal.create({
        data: {
          planId: stored.id,
          userId: user.id,
          reason,
          summary: lines.length === 1 ? lines[0] : `${lines.length} changes to ${stored.name}`,
          diff: jsonClone(diff),
          fromVersion: stored.currentVersion,
          createdBy: input.source,
          createdByChannel: input.source,
          expiresAt: new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000),
        },
      })

      return {
        result: { ...proposal, lines, replacedProposalIds: replaced },
        resultSummary: { proposalId: proposal.id, planId: proposal.planId, edits: input.edits.length, replaced: replaced.length },
        afterRef: { proposalId: proposal.id, planId: proposal.planId, status: proposal.status },
      }
    },
  })
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function repsText(min: number, max: number, amrap?: boolean) {
  if (amrap || (min === 0 && max === 0)) return 'max reps'
  return min === max ? `${min}` : `${min}–${max}`
}

/** One readable line per edit, named from the plan as it is now. */
export function describePlanEditLines(plan: StoredPlan, edits: PlanEdit[], libraryNames: Map<string, string>): string[] {
  const sessions = new Map(plan.sessions.map((s) => [s.id, s]))
  const rows = new Map(plan.sessions.flatMap((s) => s.exercises.map((e) => [e.id, { session: s, row: e }] as const)))
  const rowName = (id: string) => {
    const hit = rows.get(id)
    return hit ? hit.row.customName || hit.row.exercise.name : 'an exercise'
  }
  const sessionName = (id: string) => sessions.get(id)?.name ?? 'a session'

  return edits.map((e): string => {
    switch (e.type) {
      case 'plan.update':
        return e.name !== undefined ? `Rename the plan to “${e.name.trim()}”` : 'Change the plan goal'
      case 'schedule.set':
        return e.mode === 'ROTATION'
          ? `Run the plan as a rotation, week starting ${DAY_NAMES[e.weekStartsOn]}`
          : `Fixed days, week starting ${DAY_NAMES[e.weekStartsOn]}${e.trainingDays?.length ? `: ${e.trainingDays.map((d) => DAY_NAMES[d].slice(0, 3)).join(', ')}` : ''}`
      case 'session.update':
        return e.name !== undefined ? `Rename ${sessionName(e.sessionId)} to “${e.name.trim()}”` : `Update the notes on ${sessionName(e.sessionId)}`
      case 'session.move':
        return `Move ${sessionName(e.sessionId)} to ${DAY_NAMES[e.weekday]}${e.weekOf ? ` for the week of ${e.weekOf} only` : ''}`
      case 'session.reorder':
        return `Reorder the sessions: ${e.orderedIds.map(sessionName).join(', ')}`
      case 'week.arrange': {
        const parts = [
          ...e.moves.map((m) => `${sessionName(m.sessionId)} on ${DAY_NAMES[m.weekday]}${m.from ? ' (carried over)' : ''}`),
          ...e.skips.map((k) => `skip ${sessionName(k.sessionId)}`),
        ]
        return `The week of ${e.weekOf}: ${parts.join(', ') || 'back to the usual days'}`
      }
      case 'exercise.update': {
        const hit = rows.get(e.sessionExerciseId)
        if (!hit) return `Change ${rowName(e.sessionExerciseId)}`
        const { row } = hit
        const parts: string[] = []
        const sets = e.sets ?? row.sets
        const min = e.repsMin ?? row.repsMin
        const max = e.repsMax ?? row.repsMax
        const amrap = e.amrap ?? row.amrap
        if (e.sets !== undefined || e.repsMin !== undefined || e.repsMax !== undefined || e.amrap !== undefined) {
          parts.push(`${sets} × ${repsText(min, max, amrap)} (was ${row.sets} × ${repsText(row.repsMin, row.repsMax, row.amrap)})`)
        }
        if (e.restSeconds !== undefined) parts.push(`rest ${e.restSeconds}s (was ${row.restSeconds}s)`)
        if (e.customName !== undefined) parts.push(e.customName ? `call it “${e.customName}”` : 'use the library name')
        if (e.notes !== undefined) parts.push('new note')
        if (e.perSide !== undefined) parts.push(e.perSide ? 'per side' : 'not per side')
        if (e.warmupSets !== undefined) parts.push(e.warmupSets ? `${e.warmupSets} warm-up set${e.warmupSets === 1 ? '' : 's'} first` : 'no warm-up sets')
        return `${rowName(e.sessionExerciseId)} in ${hit.session.name}: ${parts.join(', ') || 'small change'}`
      }
      case 'exercise.add':
        return `Add ${e.customName ?? libraryNames.get(e.exerciseId) ?? 'an exercise'} to ${sessionName(e.sessionId)}: ${e.sets} × ${repsText(e.repsMin, e.repsMax)}, rest ${e.restSeconds}s${e.warmupSets ? `, ${e.warmupSets} warm-up set${e.warmupSets === 1 ? '' : 's'} first` : ''}`
      case 'exercise.remove':
        return `Remove ${rowName(e.sessionExerciseId)}${rows.get(e.sessionExerciseId) ? ` from ${rows.get(e.sessionExerciseId)!.session.name}` : ''}`
      case 'exercise.reorder':
        return `Reorder ${sessionName(e.sessionId)}: ${e.orderedIds.map(rowName).join(', ')}`
      case 'exercise.swap':
        return `Swap ${rowName(e.sessionExerciseId)} for ${e.customName ?? libraryNames.get(e.exerciseId) ?? 'another exercise'}`
      case 'exercise.superset':
        return `Superset in ${sessionName(e.sessionId)}: ${e.sessionExerciseIds.map(rowName).join(' + ')}`
      case 'exercise.unsuperset':
        return `Take ${rowName(e.sessionExerciseId)} out of its superset`
    }
  })
}

const EDIT_WORDS: Record<PlanEdit['type'], string> = {
  'plan.update': 'Renamed the plan',
  'schedule.set': 'Changed your week',
  'session.update': 'Renamed a day',
  'session.move': 'Moved a session',
  'session.reorder': 'Reordered sessions',
  'week.arrange': 'Changed this week',
  'exercise.update': 'Changed an exercise',
  'exercise.add': 'Added an exercise',
  'exercise.remove': 'Removed an exercise',
  'exercise.reorder': 'Reordered exercises',
  'exercise.swap': 'Swapped an exercise',
  'exercise.superset': 'Made a superset',
  'exercise.unsuperset': 'Took apart a superset',
}

function describeEdits(edits: PlanEdit[]): string {
  return [...new Set(edits.map((e) => EDIT_WORDS[e.type]))].join(', ')
}

interface MutationResult<T> {
  result: T
  resultSummary: unknown
  beforeRef?: unknown
  afterRef?: unknown
  correctionOf?: unknown
}

interface IdempotentMutationOptions<T> {
  user: User
  input: IdempotentServiceInput
  operation: MutationOperation
  actor: string
  channel: string
  request: unknown
  userVisibleExplanation: string
  mutate: (tx: Prisma.TransactionClient) => Promise<MutationResult<T>>
}

async function runIdempotentMutation<T>(options: IdempotentMutationOptions<T>): Promise<T> {
  const idempotencyKey = requiredIdempotencyKey(options.input.idempotencyKey)
  const requestSummary = toJsonValue(options.request)
  const requestHash = hashJson(requestSummary)

  const existing = await prisma.idempotencyRecord.findUnique({
    where: {
      userId_key: {
        userId: options.user.id,
        key: idempotencyKey,
      },
    },
  })

  if (existing) {
    return replayIdempotencyRecord<T>(existing, options.operation, requestHash)
  }

  const metadata = MUTATING_TOOL_METADATA[options.operation]

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.idempotencyRecord.create({
        data: {
          userId: options.user.id,
          key: idempotencyKey,
          operation: options.operation,
          requestHash,
          request: requestSummary,
        },
      })

      const mutation = await options.mutate(tx)
      const resultJson = toJsonValue(mutation.result)

      const ledgerEvent = await tx.mutationLedgerEvent.create({
        data: {
          userId: options.user.id,
          operation: options.operation,
          actor: options.actor,
          channel: options.channel,
          toolName: metadata.toolName,
          capability: metadata.capability,
          idempotencyKey,
          requestSummary,
          resultSummary: toJsonValue(mutation.resultSummary),
          beforeRef: optionalJsonValue(mutation.beforeRef),
          afterRef: optionalJsonValue(mutation.afterRef),
          correctionOf: optionalJsonValue(mutation.correctionOf),
          userVisibleExplanation: options.userVisibleExplanation,
        },
      })

      await tx.idempotencyRecord.update({
        where: {
          userId_key: {
            userId: options.user.id,
            key: idempotencyKey,
          },
        },
        data: {
          result: resultJson,
          ledgerEventId: ledgerEvent.id,
        },
      })

      return mutation.result
    })
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const replay = await prisma.idempotencyRecord.findUnique({
        where: {
          userId_key: {
            userId: options.user.id,
            key: idempotencyKey,
          },
        },
      })
      if (replay) {
        return replayIdempotencyRecord<T>(replay, options.operation, requestHash)
      }
    }

    throw error
  }
}

function replayIdempotencyRecord<T>(
  record: { operation: string; requestHash: string; result: Prisma.JsonValue | null },
  operation: MutationOperation,
  requestHash: string
): T {
  if (record.operation !== operation) {
    throw new ServiceError('IDEMPOTENCY_CONFLICT', 'Idempotency key was reused for a different operation.', 409, {
      field: 'idempotencyKey',
      existingOperation: record.operation,
      requestedOperation: operation,
    })
  }

  if (record.requestHash !== requestHash) {
    throw new ServiceError('IDEMPOTENCY_CONFLICT', 'Idempotency key was reused with different input.', 409, {
      field: 'idempotencyKey',
    })
  }

  if (record.result === null) {
    throw new ServiceError(
      'DUPLICATE_IDEMPOTENCY_KEY',
      'Request with this idempotency key is still processing.',
      409,
      { field: 'idempotencyKey' },
      true
    )
  }

  return record.result as T
}

function requiredIdempotencyKey(value: unknown): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim()
  }

  throw new ServiceError('VALIDATION_FAILED', 'idempotencyKey is required for mutating operations.', 400, {
    field: 'idempotencyKey',
  })
}

function idempotencyRequest(input: object): Record<string, unknown> {
  const request = { ...(input as Record<string, unknown>) }
  delete request.authId
  delete request.idempotencyKey
  return request
}

function hashJson(value: Prisma.InputJsonValue): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return stableJsonValue(value) as Prisma.InputJsonValue
}

function optionalJsonValue(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  return toJsonValue(value)
}

function stableJsonValue(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString()
  }

  if (Array.isArray(value)) {
    return value.map(stableJsonValue)
  }

  if (isRecord(value)) {
    return Object.keys(value)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        const next = stableJsonValue(value[key])
        if (next !== undefined) {
          acc[key] = next
        }
        return acc
      }, {})
  }

  if (value === undefined) {
    return undefined
  }

  return value
}

function isUniqueConstraintError(error: unknown): boolean {
  return isRecord(error) && error.code === 'P2002'
}

async function getAuthenticatedUser(authId: string | null | undefined) {
  if (!authId) {
    throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  }

  const user = await prisma.user.findUnique({
    where: { authId },
  })

  if (!user) {
    throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  }

  return user
}

async function resolveOwnedSessionForWorkout(
  userId: string,
  input: StartWorkoutInput,
  tx: Prisma.TransactionClient | typeof prisma = prisma
): Promise<{ id: string; planId: string }> {
  if (input.sessionId) {
    const session = await tx.session.findFirst({
      where: {
        id: input.sessionId,
        plan: {
          userId,
          ...(input.planId ? { id: input.planId } : {}),
        },
      },
      select: { id: true, planId: true },
    })

    if (!session) {
      throw new ServiceError('NOT_FOUND', 'Session not found.', 404)
    }

    return session
  }

  const context = await getToolContext({ authId: input.authId })
  const nextSession = context.nextSession

  if (!nextSession || !context.activePlan) {
    throw new ServiceError('NOT_FOUND', 'No available session to start.', 404)
  }

  if (input.planId && input.planId !== context.activePlan.id) {
    throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  }

  return {
    id: nextSession.id,
    planId: context.activePlan.id,
  }
}

async function getOwnedWorkoutLogs(
  userId: string,
  workoutId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  if (!workoutId || typeof workoutId !== 'string') {
    throw new ServiceError('VALIDATION_FAILED', 'workoutId is required.', 400, {
      field: 'workoutId',
    })
  }

  // Hold the row until the transaction ends. Every change reads the whole exerciseLogs
  // array and writes it back, so two changes at once (phone, watch, Claude) would
  // otherwise overwrite each other and drop sets.
  if (tx !== prisma && typeof (tx as Prisma.TransactionClient).$queryRaw === 'function') {
    await (tx as Prisma.TransactionClient).$queryRaw`SELECT id FROM "WorkoutLog" WHERE id = ${workoutId} AND "userId" = ${userId} FOR UPDATE`
  }

  const workout = await tx.workoutLog.findFirst({
    where: {
      id: workoutId,
      userId,
    },
  })

  if (!workout) {
    throw new ServiceError('NOT_FOUND', 'Workout not found.', 404)
  }

  return {
    workout,
    exerciseLogs: normalizeExerciseLogs(workout.exerciseLogs),
  }
}

/**
 * When a set happened: the phone's time for a set sent late, kept inside the workout (not before
 * it started, not in the future), else now.
 */
export function setTime(loggedAt: string | undefined, startedAt: Date | null | undefined, now = new Date()): string {
  const at = loggedAt ? new Date(loggedAt).getTime() : NaN
  if (Number.isNaN(at)) return now.toISOString()
  return new Date(Math.min(Math.max(at, startedAt ? startedAt.getTime() : at), now.getTime())).toISOString()
}

function buildSetFromInput(
  input: Pick<LogSetInput, 'exerciseId' | 'setNumber' | 'status' | 'reps' | 'weight' | 'weightKg' | 'unit' | 'rir'>,
  fallbackUnit: DisplayWeightUnit
): ExerciseLogSet {
  validateSetInput(input)
  if (input.rir !== undefined && (!Number.isInteger(input.rir) || input.rir < 0 || input.rir > 5 || input.status === 'skipped')) {
    throw new ServiceError('VALIDATION_FAILED', 'rir must be a whole number from 0 to 5, on a set that was done.', 400, { field: 'rir' })
  }

  let normalizedWeightKg = 0

  if (input.status !== 'skipped' && (input.weight !== undefined || input.weightKg !== undefined)) {
    try {
      normalizedWeightKg =
        input.weightKg !== undefined
          ? normalizeWeightInput({ weightKg: input.weightKg })
          : normalizeWeightInput({
              weight: input.weight,
              unit: input.unit ?? fallbackUnit,
            })
    } catch (error) {
      if (error instanceof WeightValidationError) {
        throw new ServiceError('VALIDATION_FAILED', error.message, 400)
      }
      throw error
    }
  }

  return {
    status: input.status,
    reps: input.status === 'skipped' ? 0 : input.reps!,
    weightKg: normalizedWeightKg,
    loggedAt: new Date().toISOString(),
    ...(input.rir !== undefined ? { rir: input.rir } : {}),
  }
}

function validateSetInput(
  input: Pick<LogSetInput, 'exerciseId' | 'setNumber' | 'status' | 'reps'>
) {
  if (!input.exerciseId || typeof input.exerciseId !== 'string') {
    throw new ServiceError('VALIDATION_FAILED', 'exerciseId is required.', 400, {
      field: 'exerciseId',
    })
  }

  if (!Number.isInteger(input.setNumber) || input.setNumber < 1 || input.setNumber > MAX_SET_NUMBER) {
    throw new ServiceError(
      'VALIDATION_FAILED',
      `setNumber must be an integer between 1 and ${MAX_SET_NUMBER}.`,
      400,
      { field: 'setNumber' }
    )
  }

  if (!VALID_SET_STATUSES.has(input.status)) {
    throw new ServiceError('VALIDATION_FAILED', 'status must be one of: done, skipped, adjusted.', 400, {
      field: 'status',
    })
  }

  if (input.status !== 'skipped') {
    if (typeof input.reps !== 'number' || !Number.isFinite(input.reps) || input.reps < 0) {
      throw new ServiceError('VALIDATION_FAILED', 'reps must be a non-negative number.', 400, {
        field: 'reps',
      })
    }
  }
}

function normalizeExerciseLogs(value: Prisma.JsonValue): ExerciseLog[] {
  return Array.isArray(value) ? (value as unknown as ExerciseLog[]) : []
}

/**
 * The log for one plan row. With a slot, only that row's log matches, or an older log of the
 * same exercise written before slots existed (claimed for this row). Without a slot, the
 * first log of the exercise, as before.
 */
export function findExerciseLog(exerciseLogs: ExerciseLog[], exerciseId: string, slot?: string | null): ExerciseLog | undefined {
  if (!slot) return exerciseLogs.find((log) => log.exerciseId === exerciseId)
  return (
    exerciseLogs.find((log) => log.exerciseId === exerciseId && log.slot === slot) ??
    exerciseLogs.find((log) => log.exerciseId === exerciseId && !log.slot)
  )
}

export function getOrCreateExerciseLog(exerciseLogs: ExerciseLog[], exerciseId: string, slot?: string | null): ExerciseLog {
  let exerciseLog = findExerciseLog(exerciseLogs, exerciseId, slot)
  if (!exerciseLog) {
    exerciseLog = { exerciseId, ...(slot ? { slot } : {}), sets: [] }
    exerciseLogs.push(exerciseLog)
  } else if (slot && !exerciseLog.slot) {
    exerciseLog.slot = slot
  }
  return exerciseLog
}

/**
 * Puts a set at its number (counting from 1). When an earlier set never arrived, its slot
 * is left empty (null) instead of a hole, which the database can't store: a hole made the
 * write fail, and every later retry of that set failed the same way.
 */
function placeSet(sets: ExerciseLogSet[], setNumber: number, set: ExerciseLogSet) {
  for (let i = 0; i < setNumber - 1; i++) if (sets[i] === undefined) (sets as (ExerciseLogSet | null)[])[i] = null
  sets[setNumber - 1] = set
}

function stripCorrections(set: ExerciseLogSet): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...set }
  delete rest.corrections
  return rest
}

function parseProposalInput(input: ProposePlanChangeInput) {
  const reason = stringOrDefault(input.reason, '')
  if (!reason) {
    throw new ServiceError('VALIDATION_FAILED', 'reason is required.', 400, { field: 'reason' })
  }

  return {
    reason,
    summary: stringOrDefault(
      input.summary,
      'This is a proposed plan change. Review it before approval.'
    ),
    diff: parseDiff(input.diff, input.changes),
    createdBy: stringOrDefault(input.createdBy, 'user'),
    createdByChannel: stringOrDefault(input.createdByChannel, 'api'),
    expiresAt: parseExpiresAt(input.expiresAt),
  }
}

function parseDiff(diff: unknown, changes: unknown): Prisma.InputJsonValue {
  if (diff !== undefined) {
    if (!isJsonCompatible(diff)) {
      throw new ServiceError('VALIDATION_FAILED', 'diff must be JSON-compatible.', 400, {
        field: 'diff',
      })
    }
    return diff as Prisma.InputJsonValue
  }

  if (changes !== undefined) {
    if (!isJsonCompatible(changes)) {
      throw new ServiceError('VALIDATION_FAILED', 'changes must be JSON-compatible.', 400, {
        field: 'changes',
      })
    }
    return { changes: changes as Prisma.InputJsonValue }
  }

  return {
    changes: [
      {
        type: 'unspecified_plan_change',
        explanation: 'A specific structured diff was not provided yet.',
      },
    ],
  }
}

function parseExpiresAt(value: string | Date | null | undefined): Date {
  if (value === undefined || value === null || value === '') {
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + 7)
    return expiresAt
  }

  const expiresAt = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(expiresAt.getTime())) {
    throw new ServiceError('VALIDATION_FAILED', 'expiresAt must be a valid ISO timestamp.', 400, {
      field: 'expiresAt',
    })
  }

  return expiresAt
}

function assertProposalCanMutate(
  proposal: {
    id: string
    status: string
    expiresAt: Date
    fromVersion: number
    plan: { currentVersion: number }
  },
  action: 'approved'
) {
  if (isExpired(proposal)) {
    throw new ServiceError('EXPIRED_PROPOSAL', `This proposal has expired and cannot be ${action}.`, 409, {
      proposalId: proposal.id,
    })
  }

  if (proposal.plan.currentVersion !== proposal.fromVersion) {
    throw new ServiceError('STALE_PROPOSAL', 'This proposal is stale because the plan changed after it was created.', 409, {
      proposalId: proposal.id,
      fromVersion: proposal.fromVersion,
      currentVersion: proposal.plan.currentVersion,
    })
  }

  if (proposal.status !== 'PENDING') {
    throw new ServiceError('VALIDATION_FAILED', `Only pending proposals can be ${action}.`, 400, {
      proposalId: proposal.id,
      status: proposal.status,
    })
  }
}

function parseSupportedPlanChanges(diff: Prisma.JsonValue): MoveSessionChange[] {
  if (!isRecord(diff) || !Array.isArray(diff.changes)) {
    throw new ServiceError('VALIDATION_FAILED', 'diff.changes must be an array.', 400, {
      field: 'diff.changes',
    })
  }

  return diff.changes.map((change, index) => {
    if (!isRecord(change) || change.type !== 'move_session') {
      throw new ServiceError('VALIDATION_FAILED', 'Only move_session plan changes are supported right now.', 400, {
        field: `diff.changes.${index}.type`,
      })
    }

    const rawFrom = isRecord(change.from) ? change.from.dayIndex : undefined
    const rawTo = isRecord(change.to) ? change.to.dayIndex : undefined
    const from = typeof rawFrom === 'number' ? rawFrom : undefined
    const to = typeof rawTo === 'number' ? rawTo : undefined
    if (
      typeof from !== 'number' ||
      typeof to !== 'number' ||
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      to < 0
    ) {
      throw new ServiceError('VALIDATION_FAILED', 'move_session requires from.dayIndex and to.dayIndex.', 400, {
        field: `diff.changes.${index}`,
      })
    }

    return {
      type: 'move_session',
      from: { dayIndex: from },
      to: { dayIndex: to },
    }
  })
}

async function applyPlanChange(
  tx: Prisma.TransactionClient,
  planId: string,
  change: MoveSessionChange
) {
  const movingSession = await tx.session.findFirst({
    where: { planId, dayIndex: change.from.dayIndex },
    select: { id: true, dayIndex: true },
  })

  if (!movingSession) {
    throw new ServiceError('VALIDATION_FAILED', 'No session exists at from.dayIndex.', 400, {
      fromDayIndex: change.from.dayIndex,
    })
  }

  const displacedSession = await tx.session.findFirst({
    where: {
      planId,
      dayIndex: change.to.dayIndex,
      id: { not: movingSession.id },
    },
    select: { id: true },
  })

  if (displacedSession) {
    await tx.session.update({
      where: { id: displacedSession.id },
      data: { dayIndex: change.from.dayIndex },
    })
  }

  await tx.session.update({
    where: { id: movingSession.id },
    data: { dayIndex: change.to.dayIndex },
  })
}

async function restorePlanSnapshot(
  tx: Prisma.TransactionClient,
  planId: string,
  snapshot: PlanSnapshot,
  nextVersion: number
) {
  await tx.plan.update({
    where: { id: planId },
    data: {
      name: snapshot.name,
      description: snapshot.description,
      weeksTotal: snapshot.weeksTotal,
      daysPerWeek: snapshot.daysPerWeek,
      currentWeek: snapshot.currentWeek,
      currentVersion: nextVersion,
      isActive: snapshot.isActive,
      ...(snapshot.goal !== undefined ? { goal: snapshot.goal } : {}),
      ...(snapshot.scheduleMode !== undefined ? { scheduleMode: snapshot.scheduleMode } : {}),
      ...(snapshot.weekStartsOn !== undefined ? { weekStartsOn: snapshot.weekStartsOn } : {}),
      ...(snapshot.weekMoves !== undefined ? { weekMoves: toJsonInput(snapshot.weekMoves) } : {}),
      ...(snapshot.guidance !== undefined ? { guidance: toJsonInput(snapshot.guidance) } : {}),
      ...(snapshot.progressionRules !== undefined
        ? { progressionRules: toJsonInput(snapshot.progressionRules) }
        : {}),
      ...(snapshot.milestones !== undefined ? { milestones: toJsonInput(snapshot.milestones) } : {}),
    },
  })

  for (const session of snapshot.sessions) {
    await tx.session.upsert({
      where: { id: session.id },
      update: {
        name: session.name,
        dayIndex: session.dayIndex,
        estimatedMinutes: session.estimatedMinutes,
        focusAreas: session.focusAreas,
        ...sessionDetailFields(session),
      },
      create: {
        id: session.id,
        planId,
        name: session.name,
        dayIndex: session.dayIndex,
        estimatedMinutes: session.estimatedMinutes,
        focusAreas: session.focusAreas,
        ...sessionDetailFields(session),
      },
    })

    const snapshotExerciseIds = session.exercises.map((exercise) => exercise.id)
    await tx.sessionExercise.deleteMany({
      where: {
        sessionId: session.id,
        ...(snapshotExerciseIds.length > 0 ? { id: { notIn: snapshotExerciseIds } } : {}),
      },
    })

    for (const exercise of session.exercises) {
      await tx.sessionExercise.upsert({
        where: { id: exercise.id },
        update: {
          exerciseId: exercise.exerciseId,
          order: exercise.order,
          sets: exercise.sets,
          repsMin: exercise.repsMin,
          repsMax: exercise.repsMax,
          restSeconds: exercise.restSeconds,
          suggestedWeightKg: exercise.suggestedWeightKg,
          notes: exercise.notes,
          ...exerciseDetailFields(exercise),
        },
        create: {
          id: exercise.id,
          sessionId: session.id,
          exerciseId: exercise.exerciseId,
          order: exercise.order,
          sets: exercise.sets,
          repsMin: exercise.repsMin,
          repsMax: exercise.repsMax,
          restSeconds: exercise.restSeconds,
          suggestedWeightKg: exercise.suggestedWeightKg,
          notes: exercise.notes,
          ...exerciseDetailFields(exercise),
        },
      })
    }
  }
}

async function getPlanSnapshot(tx: Prisma.TransactionClient, planId: string) {
  return tx.plan.findUnique({
    where: { id: planId },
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
}

// Fields added for imported plans. Older snapshots don't have them, so each is optional
// and only restored when present.
interface SessionDetailSnapshot {
  weekday?: number | null
  kind?: 'TRAINING' | 'REST'
  subtitle?: string | null
  note?: string | null
  options?: unknown
}

interface ExerciseDetailSnapshot {
  customName?: string | null
  warmupSets?: number
  perSide?: boolean
  amrap?: boolean
  section?: string | null
  supersetGroup?: string | null
  alternativeExerciseId?: string | null
  sourceText?: string | null
  matchConfidence?: number | null
}

function pickDefined<T extends object>(source: T, keys: Array<keyof T>): Partial<T> {
  const out: Partial<T> = {}
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key]
  }
  return out
}

function sessionDetailFields(session: SessionDetailSnapshot) {
  const { options, ...rest } = pickDefined(session, ['weekday', 'kind', 'subtitle', 'note', 'options'])
  return options === undefined ? rest : { ...rest, options: toJsonInput(options) }
}

function exerciseDetailFields(exercise: ExerciseDetailSnapshot) {
  return pickDefined(exercise, [
    'customName',
    'warmupSets',
    'perSide',
    'amrap',
    'section',
    'supersetGroup',
    'alternativeExerciseId',
    'sourceText',
    'matchConfidence',
  ])
}

function toJsonInput(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue)
}

interface PlanSnapshot {
  goal?: string | null
  scheduleMode?: ScheduleMode
  weekStartsOn?: number
  weekMoves?: WeekMove[] | null
  guidance?: unknown
  progressionRules?: unknown
  milestones?: unknown
  name: string
  description: string | null
  weeksTotal: number
  daysPerWeek: number
  currentWeek: number
  isActive: boolean
  sessions: Array<SessionDetailSnapshot & {
    id: string
    name: string
    dayIndex: number
    estimatedMinutes: number
    focusAreas: string[]
    exercises: Array<ExerciseDetailSnapshot & {
      id: string
      exerciseId: string
      order: number
      sets: number
      repsMin: number
      repsMax: number
      restSeconds: number
      suggestedWeightKg: number | null
      notes: string | null
    }>
  }>
}

function parsePlanSnapshot(value: Prisma.JsonValue): PlanSnapshot {
  if (!isRecord(value) || !Array.isArray(value.sessions)) {
    throw new ServiceError('VALIDATION_FAILED', 'Plan version snapshot is not restorable.', 400)
  }

  return value as unknown as PlanSnapshot
}

/**
 * Taken just before the week start changes: the program weeks counted so far under the old
 * start, and the first day of the old and of the new week the change falls in. See WeekAnchor.
 */
async function weekAnchorAt(tx: Prisma.TransactionClient, planId: string, newStart: number, hint: string | null): Promise<WeekAnchor | null> {
  const plan = await tx.plan.findUnique({ where: { id: planId }, select: { id: true, userId: true, weekStartsOn: true, weeksTotal: true, weekAnchor: true } })
  if (!plan) return null

  const zone = hint ?? (await tx.pushDevice.findFirst({ where: { userId: plan.userId }, orderBy: { updatedAt: 'desc' }, select: { timeZone: true } }))?.timeZone ?? null
  const now = new Date()
  const week = await currentPlanWeek(plan, zone, now, tx)
  const local = zone ? wallClock(now, zone) : now
  return { carried: week - 1, from: dateKey(startOfWeek(local, plan.weekStartsOn)), to: dateKey(startOfWeek(local, newStart)) }
}

/** The program week the person is in now, counted from their first finished workout on this plan. */
export async function currentPlanWeek(
  plan: { id: string; weekStartsOn: number | null; weeksTotal: number; weekAnchor?: unknown },
  timeZone: string | null,
  now: Date = new Date(),
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<number> {
  const done = await db.workoutLog.findMany({
    where: { planId: plan.id, completedAt: { not: null } },
    select: { sessionId: true, startedAt: true, completedAt: true, timeZone: true },
  })
  const local = (d: Date) => (timeZone ? wallClock(d, timeZone) : d)
  const times = done.flatMap((w) => {
    const t = workoutTime(onReadersClock(w, timeZone))
    return t === null ? [] : [new Date(t)]
  })
  return planWeek(times, plan.weekStartsOn, plan.weeksTotal, local(now), parseWeekAnchor(plan.weekAnchor))
}

type ZonedWorkout = Pick<WorkoutLog, 'sessionId' | 'completedAt' | 'startedAt'> & { timeZone?: string | null }

/**
 * A workout ready for the schedule code, which reads every date as the reader's wall clock.
 * One that knows its own zone is read on the clock where it was done (the schedule code does
 * that); an older one without a zone is read on the reader's clock.
 */
export function onReadersClock(w: ZonedWorkout, timeZone: string | null) {
  if (w.timeZone || !timeZone) return { sessionId: w.sessionId, completedAt: w.completedAt, startedAt: w.startedAt, timeZone: w.timeZone ?? null }
  return {
    sessionId: w.sessionId,
    completedAt: w.completedAt ? wallClock(new Date(w.completedAt), timeZone) : null,
    startedAt: w.startedAt ? wallClock(new Date(w.startedAt), timeZone) : null,
    timeZone: null,
  }
}

export function nextSessionFor<S extends ScheduleSession>(
  plan: SchedulePlan<S>,
  recentWorkouts: ZonedWorkout[],
  timeZone: string | null,
  now: Date = new Date()
): S | null {
  const local = recentWorkouts.map((w) => onReadersClock(w, timeZone))
  if (!timeZone) return nextSession(plan, local, now)
  const activatedAt = plan.activatedAt ? wallClock(new Date(plan.activatedAt), timeZone) : plan.activatedAt
  return nextSession({ ...plan, activatedAt }, local, wallClock(now, timeZone))
}

export function getNextSessionFromPlan<S extends ScheduleSession>(
  plan: SchedulePlan<S>,
  recentWorkouts: Array<Pick<WorkoutLog, 'sessionId' | 'completedAt' | 'startedAt'>>,
  now: Date = new Date()
): S | null {
  return nextSession(plan, recentWorkouts, now)
}

function buildCompletionVoiceHistory(
  userLogs: WorkoutLog[],
  activePlan: { currentWeek: number; daysPerWeek: number } | null,
  duration: number
): UserHistory {
  return {
    totalWorkouts: userLogs.length,
    totalWeeks: activePlan?.currentWeek || 1,
    currentStreak: 0,
    sessionsThisWeek: userLogs.filter((log) => {
      const startOfWeek = getStartOfWeek(new Date())
      return log.completedAt && new Date(log.completedAt) >= startOfWeek
    }).length,
    targetSessionsPerWeek: activePlan?.daysPerWeek || 3,
    consecutiveWeeksHitTarget: 0,
    missedDaysThisWeek: [],
    skippedFridays: 0,
    exerciseHistory: {},
    daysSinceLastWorkout: 0,
    averageSessionDuration: duration,
  }
}

function calculateDuration(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 1000 / 60)
}

function getStartOfWeek(date: Date): Date {
  const d = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  d.setDate(diff)
  d.setHours(0, 0, 0, 0)
  return d
}

function isExpired(proposal: { expiresAt: Date }): boolean {
  return proposal.expiresAt.getTime() <= Date.now()
}

function stringOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonCompatible(value: unknown): boolean {
  if (value === null) return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.every(isJsonCompatible)
  if (isRecord(value)) return Object.values(value).every(isJsonCompatible)
  return false
}

function jsonClone<T>(value: T): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}
