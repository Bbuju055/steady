import { prisma } from '../db/client'
import { exerciseLogs } from './history'
import { ServiceError } from './tool-core'

/**
 * What the Progress tab shows: all-time totals, plus a summary of each finished workout in
 * the recent window (newest first). One workout opens in full with workoutDetail.
 */

export interface WorkoutSummary {
  id: string
  sessionId: string
  sessionName: string
  startedAt: string
  completedAt: string

  timeZone: string | null
  feeling: 'EASY' | 'RIGHT' | 'HARD' | null

  sets: number
  volumeKg: number
  minutes: number
}

type ParsedLogs = ReturnType<typeof exerciseLogs.parse>

function workingSets(logs: ParsedLogs) {
  return logs.flatMap((l) => l.sets.filter((s) => s && s.status !== 'skipped' && (s.reps ?? 0) > 0).map((s) => ({ reps: s!.reps ?? 0, weightKg: s!.weightKg ?? 0 })))
}

function readLogs(workoutId: string, raw: unknown): ParsedLogs {
  const parsed = exerciseLogs.safeParse(raw)
  if (parsed.success) return parsed.data
  console.warn(`Workout ${workoutId} has unreadable exercise logs; counted as empty.`, parsed.error.issues[0])
  return []
}

async function userId(authId: string | null | undefined) {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user.id
}

const MAX_DAYS = 365

export async function progressSummary(authId: string | null | undefined, days = 56) {
  const owner = await userId(authId)
  const since = new Date(Date.now() - Math.min(Math.max(days, 1), MAX_DAYS) * 24 * 60 * 60 * 1000)
  const done = await prisma.workoutLog.findMany({
    where: { userId: owner, completedAt: { not: null } },
    orderBy: { startedAt: 'desc' },
    select: { id: true, sessionId: true, startedAt: true, completedAt: true, timeZone: true, feeling: true, exerciseLogs: true, session: { select: { name: true } } },
    take: 5000,
  })

  const totals = { workouts: done.length, sets: 0, volumeKg: 0 }
  const workouts: WorkoutSummary[] = []
  for (const w of done) {
    const sets = workingSets(readLogs(w.id, w.exerciseLogs))
    const volumeKg = sets.reduce((n, s) => n + s.weightKg * s.reps, 0)
    totals.sets += sets.length
    totals.volumeKg += volumeKg
    if (w.startedAt >= since) {
      workouts.push({
        id: w.id,
        sessionId: w.sessionId,
        sessionName: w.session.name,
        startedAt: w.startedAt.toISOString(),
        completedAt: w.completedAt!.toISOString(),
        timeZone: w.timeZone,
        feeling: w.feeling,
        sets: sets.length,
        volumeKg: Math.round(volumeKg * 10) / 10,
        minutes: Math.max(1, Math.round((w.completedAt!.getTime() - w.startedAt.getTime()) / 60_000)),
      })
    }
  }
  totals.volumeKg = Math.round(totals.volumeKg)
  return { totals, workouts }
}

/** One finished workout, set by set, with exercise names. */
export async function workoutDetail(authId: string | null | undefined, workoutId: string) {
  const owner = await userId(authId)
  const w = await prisma.workoutLog.findFirst({
    where: { id: workoutId, userId: owner },
    select: { id: true, startedAt: true, completedAt: true, timeZone: true, feeling: true, exerciseLogs: true, session: { select: { name: true } } },
  })
  if (!w) throw new ServiceError('NOT_FOUND', 'Workout not found.', 404)
  const logs = readLogs(w.id, w.exerciseLogs)
  const names = new Map(
    (await prisma.exercise.findMany({ where: { id: { in: logs.map((l) => l.exerciseId) } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]),
  )
  return {
    id: w.id,
    sessionName: w.session.name,
    startedAt: w.startedAt.toISOString(),
    completedAt: w.completedAt?.toISOString() ?? null,
    timeZone: w.timeZone,
    feeling: w.feeling,
    minutes: w.completedAt ? Math.max(1, Math.round((w.completedAt.getTime() - w.startedAt.getTime()) / 60_000)) : null,
    exercises: logs.map((l) => ({
      exerciseId: l.exerciseId,
      ...(typeof l.slot === 'string' ? { slot: l.slot } : {}),
      name: names.get(l.exerciseId) ?? 'Exercise',
      sets: l.sets.map((s) => (s ? { status: s.status, reps: s.reps ?? 0, weightKg: s.weightKg ?? 0, ...(s.rir !== undefined ? { rir: s.rir } : {}) } : null)),
      extraSets: (l.extraSets ?? []).map((x) => ({ kind: x.kind, reps: x.reps, weightKg: x.weightKg })),
    })),
  }
}
