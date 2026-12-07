import { prisma } from '../../db/client'
import { exerciseLogs } from '../history'
import { ServiceError, nextSessionFor } from '../tool-core'
import { parseWeekChanges } from '../schedule'
import { searchExercises } from '../import/service'
import { connectionAccess, effectiveAccess } from './permissions'
import { isDemoAuthId } from './limits'

/**
 * What an outside app (Claude) can read through the connector: plans and workout history.
 * Never check-ins, body weight, photos, Apple Health data or the health context field.
 * Weights stay in kg; displayWeightUnit says how the person reads them.
 */

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
const MAX_HISTORY_DAYS = 365
const MAX_HISTORY_WORKOUTS = 40

export async function connectorUser(authId: string) {
  const user = await prisma.user.findUnique({
    where: { authId },
    select: { id: true, name: true, displayWeightUnit: true, experienceLevel: true, trainingLocation: true, preferredDays: true },
  })
  if (!user) {
    throw new ServiceError('NOT_FOUND', 'No Steady account yet. Open the Steady app once and sign in with Apple, then try again.', 404)
  }
  return user
}

async function timeZoneOf(userId: string): Promise<string | null> {
  const device = await prisma.pushDevice.findFirst({ where: { userId }, orderBy: { updatedAt: 'desc' }, select: { timeZone: true } })
  return device?.timeZone ?? null
}

const round1 = (n: number) => Math.round(n * 10) / 10
const dayName = (weekday: number | null | undefined) => (weekday === null || weekday === undefined ? null : DAY_NAMES[weekday] ?? null)

function workingSets(raw: unknown) {
  const parsed = exerciseLogs.safeParse(raw)
  if (!parsed.success) return []
  return parsed.data.map((log) => ({
    exerciseId: log.exerciseId,
    sets: log.sets
      .filter((s) => s && s.status !== 'skipped' && (s.reps ?? 0) > 0)
      .map((s) => ({ reps: s!.reps ?? 0, weightKg: s!.weightKg ?? 0, ...(s!.rir !== undefined ? { rir: s!.rir } : {}) })),
  }))
}

const minutesBetween = (a: Date, b: Date | null) => (b ? Math.max(1, Math.round((b.getTime() - a.getTime()) / 60_000)) : null)

export async function getOverview(authId: string) {
  const user = await connectorUser(authId)
  const plan = await prisma.plan.findFirst({
    where: { userId: user.id, isActive: true },
    include: { sessions: { orderBy: { dayIndex: 'asc' }, include: { _count: { select: { exercises: true } } } } },
  })
  const recent = await prisma.workoutLog.findMany({
    where: { userId: user.id },
    orderBy: { startedAt: 'desc' },
    take: 10,
    select: { id: true, sessionId: true, startedAt: true, completedAt: true, timeZone: true, feeling: true, session: { select: { name: true } } },
  })
  const pending = await prisma.planChangeProposal.count({ where: { userId: user.id, status: 'PENDING', createdByChannel: 'claude' } })
  const access = await connectionAccess(user.id)
  const demo = isDemoAuthId(authId)
  const timeZone = await timeZoneOf(user.id)
  const next = plan ? nextSessionFor({ ...plan, weekMoves: parseWeekChanges(plan.weekMoves) }, recent, timeZone) : null

  return {
    displayWeightUnit: user.displayWeightUnit,
    experienceLevel: user.experienceLevel,
    trainingLocation: user.trainingLocation,
    timeZone,
    activePlan: plan
      ? {
          id: plan.id,
          name: plan.name,
          goal: plan.goal,
          version: plan.currentVersion,
          claudeAccess: effectiveAccess(access, plan.claudeAccess, demo),
          scheduleMode: plan.scheduleMode,
          weekStartsOn: DAY_NAMES[plan.weekStartsOn] ?? 'Monday',
          sessions: plan.sessions.map((s) => ({
            id: s.id,
            name: s.name,
            kind: s.kind,
            weekday: dayName(s.weekday),
            exercises: s._count.exercises,
          })),
          nextSession: next ? { id: next.id, name: next.name, weekday: dayName(next.weekday) } : null,
        }
      : null,
    recentWorkouts: recent.slice(0, 5).map((w) => ({
      id: w.id,
      session: w.session.name,
      date: w.startedAt.toISOString(),
      finished: w.completedAt !== null,
      minutes: minutesBetween(w.startedAt, w.completedAt),
      feeling: w.feeling,
    })),
    pendingProposalsFromClaude: pending,
    claudeAccess: effectiveAccess(access, null, demo),
  }
}

export async function listPlansForConnector(authId: string) {
  const user = await connectorUser(authId)
  const plans = await prisma.plan.findMany({
    where: { userId: user.id, deletedAt: null },
    orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    select: { id: true, name: true, goal: true, isActive: true, source: true, currentVersion: true, updatedAt: true, claudeAccess: true, _count: { select: { sessions: true } } },
    take: 50,
  })
  const access = await connectionAccess(user.id)
  const demo = isDemoAuthId(authId)
  return plans.map((p) => ({
    id: p.id,
    name: p.name,
    goal: p.goal,
    active: p.isActive,
    source: p.source,
    version: p.currentVersion,
    claudeAccess: effectiveAccess(access, p.claudeAccess, demo),
    sessions: p._count.sessions,
    updatedAt: p.updatedAt.toISOString(),
  }))
}

export async function getPlanForConnector(authId: string, planId: string) {
  const user = await connectorUser(authId)
  const plan = await prisma.plan.findFirst({
    where: { id: planId, userId: user.id, deletedAt: null },
    include: {
      sessions: {
        orderBy: { dayIndex: 'asc' },
        include: { exercises: { orderBy: { order: 'asc' }, include: { exercise: { select: { name: true, createdByUserId: true } } } } },
      },
    },
  })
  if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  const access = await connectionAccess(user.id)

  return {
    id: plan.id,
    name: plan.name,
    goal: plan.goal,
    active: plan.isActive,
    version: plan.currentVersion,
    claudeAccess: effectiveAccess(access, plan.claudeAccess, isDemoAuthId(authId)),
    scheduleMode: plan.scheduleMode,
    weekStartsOn: plan.weekStartsOn,
    weekStartsOnName: DAY_NAMES[plan.weekStartsOn] ?? 'Monday',
    weekMoves: parseWeekChanges(plan.weekMoves),
    startsOn: plan.startsOn?.toISOString().slice(0, 10) ?? null,
    guidance: plan.guidance,
    progressionRules: plan.progressionRules,
    milestones: plan.milestones,
    sessions: plan.sessions.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      dayIndex: s.dayIndex,
      weekday: s.weekday,
      weekdayName: dayName(s.weekday),
      subtitle: s.subtitle,
      note: s.note,
      estimatedMinutes: s.estimatedMinutes,
      exercises: s.exercises.map((e) => ({
        sessionExerciseId: e.id,
        exerciseId: e.exerciseId,
        name: e.customName || e.exercise.name,
        libraryName: e.exercise.name,
        custom: e.exercise.createdByUserId !== null,
        section: e.section,
        sets: e.sets,
        repsMin: e.repsMin,
        repsMax: e.repsMax,
        perSide: e.perSide,
        amrap: e.amrap,
        restSeconds: e.restSeconds,
        warmupSets: e.warmupSets,
        targetWeightKg: e.suggestedWeightKg,
        supersetGroup: e.supersetGroup,
        notes: e.notes,
      })),
    })),
  }
}

function parseDay(value: string | undefined, field: string): Date | null {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) throw new ServiceError('VALIDATION_FAILED', `${field} must be a date like 2026-11-01.`, 400, { field })
  return d
}

export async function getTrainingHistory(authId: string, input: { from?: string; to?: string; limit?: number }) {
  const user = await connectorUser(authId)
  const to = parseDay(input.to, 'to') ?? new Date()
  const from = parseDay(input.from, 'from') ?? new Date(to.getTime() - 28 * 24 * 60 * 60 * 1000)
  if (from > to) throw new ServiceError('VALIDATION_FAILED', '"from" must be before "to".', 400)
  if (to.getTime() - from.getTime() > MAX_HISTORY_DAYS * 24 * 60 * 60 * 1000) {
    throw new ServiceError('VALIDATION_FAILED', `Ask for at most ${MAX_HISTORY_DAYS} days at a time.`, 400)
  }
  const limit = Math.min(Math.max(input.limit ?? 20, 1), MAX_HISTORY_WORKOUTS)

  const workouts = await prisma.workoutLog.findMany({
    where: { userId: user.id, completedAt: { not: null }, startedAt: { gte: from, lte: to } },
    orderBy: { startedAt: 'desc' },
    take: limit + 1,
    select: { id: true, startedAt: true, completedAt: true, feeling: true, notes: true, exerciseLogs: true, session: { select: { name: true } } },
  })
  const page = workouts.slice(0, limit)
  const logs = page.map((w) => ({ w, logs: workingSets(w.exerciseLogs) }))
  const ids = [...new Set(logs.flatMap((l) => l.logs.map((x) => x.exerciseId)))]
  const names = new Map((await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]))

  return {
    displayWeightUnit: user.displayWeightUnit,
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
    workouts: logs.map(({ w, logs: l }) => ({
      id: w.id,
      session: w.session.name,
      date: w.startedAt.toISOString(),
      minutes: minutesBetween(w.startedAt, w.completedAt),
      feeling: w.feeling,
      notes: w.notes,
      exercises: l
        .filter((x) => x.sets.length > 0)
        .map((x) => ({ exerciseId: x.exerciseId, name: names.get(x.exerciseId) ?? 'Exercise', sets: x.sets })),
    })),
    more: workouts.length > limit ? 'More workouts in this range. Narrow the dates or raise the limit.' : null,
  }
}

/** Epley estimate; a single rep is the lift itself. */
export const estimatedOneRepMax = (weightKg: number, reps: number) => (reps <= 1 ? weightKg : weightKg * (1 + reps / 30))

export async function getExerciseProgress(authId: string, input: { exerciseId: string; days?: number }) {
  const user = await connectorUser(authId)
  const exercise = await prisma.exercise.findFirst({
    where: { id: input.exerciseId, OR: [{ createdByUserId: null }, { createdByUserId: user.id }] },
    select: { id: true, name: true },
  })
  if (!exercise) throw new ServiceError('NOT_FOUND', 'Exercise not found. Use search_exercises to find its id.', 404)
  const days = Math.min(Math.max(input.days ?? 180, 7), MAX_HISTORY_DAYS)
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const workouts = await prisma.workoutLog.findMany({
    where: { userId: user.id, completedAt: { not: null }, startedAt: { gte: since } },
    orderBy: { startedAt: 'asc' },
    select: { startedAt: true, exerciseLogs: true },
    take: 600,
  })

  const sessions = workouts.flatMap((w) => {
    const sets = workingSets(w.exerciseLogs).filter((l) => l.exerciseId === exercise.id).flatMap((l) => l.sets)
    const log = { sets }
    if (log.sets.length === 0) return []
    const best = log.sets.reduce((a, b) => (estimatedOneRepMax(b.weightKg, b.reps) > estimatedOneRepMax(a.weightKg, a.reps) ? b : a))
    return [{
      date: w.startedAt.toISOString().slice(0, 10),
      sets: log.sets.map((s) => ({ reps: s.reps, weightKg: s.weightKg })),
      bestSet: { reps: best.reps, weightKg: best.weightKg },
      estimatedOneRepMaxKg: round1(estimatedOneRepMax(best.weightKg, best.reps)),
      volumeKg: round1(log.sets.reduce((n, s) => n + s.reps * s.weightKg, 0)),
    }]
  })

  const first = sessions[0]
  const last = sessions[sessions.length - 1]
  const top = sessions.reduce<(typeof sessions)[number] | null>((a, b) => (!a || b.estimatedOneRepMaxKg > a.estimatedOneRepMaxKg ? b : a), null)
  return {
    exercise,
    displayWeightUnit: user.displayWeightUnit,
    days,
    timesTrained: sessions.length,
    bestEstimatedOneRepMax: top ? { kg: top.estimatedOneRepMaxKg, date: top.date } : null,
    changeKg: first && last && sessions.length > 1 ? round1(last.estimatedOneRepMaxKg - first.estimatedOneRepMaxKg) : null,

    recentSessions: sessions.slice(-12),
  }
}

export async function searchExercisesForConnector(authId: string, input: { query?: string; limit?: number }) {
  await connectorUser(authId)
  const rows = await searchExercises({ authId, q: input.query, limit: Math.min(input.limit ?? 15, 40) })
  return rows.map((e) => ({ id: e.id, name: e.name, movementPattern: e.movementPattern, muscleGroups: e.muscleGroups, equipment: e.equipment }))
}
