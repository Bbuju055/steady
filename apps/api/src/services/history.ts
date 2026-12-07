import { z } from 'zod'
import { prisma } from '../db/client'
import { ServiceError } from './tool-core'

/**
 * Per-exercise training history from completed workouts, oldest first. Weights stay in kg;
 * the phone converts them to the person's unit. Feeds stall detection and the history screen.
 */

export interface HistoryEntry {
  workoutId: string
  date: string
  sets: { weightKg: number; reps: number }[]
}

export const exerciseLogs = z.array(
  z.object({
    exerciseId: z.string(),
    sets: z.array(z.object({ status: z.string(), reps: z.number().optional(), weightKg: z.number().optional(), rir: z.number().optional() }).passthrough().nullable()),
    extraSets: z.array(z.object({ kind: z.string(), reps: z.number(), weightKg: z.number() }).passthrough()).optional(),
  }).passthrough(),
)

const MAX_DAYS = 365

export async function exerciseHistory(authId: string | null | undefined, exerciseIds: string[], days = 180) {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  const since = new Date(Date.now() - Math.min(Math.max(days, 1), MAX_DAYS) * 24 * 60 * 60 * 1000)
  const workouts = await prisma.workoutLog.findMany({
    where: { userId: user.id, completedAt: { not: null }, startedAt: { gte: since } },
    orderBy: { startedAt: 'asc' },
    select: { id: true, startedAt: true, exerciseLogs: true },
    take: 600,
  })

  const wanted = new Set(exerciseIds)
  const out: Record<string, HistoryEntry[]> = Object.fromEntries(exerciseIds.map((id) => [id, []]))
  for (const w of workouts) {
    const parsed = exerciseLogs.safeParse(w.exerciseLogs)
    if (!parsed.success) {
      console.warn(`Workout ${w.id} has unreadable exercise logs; left out of history.`, parsed.error.issues[0])
      continue
    }
    for (const log of parsed.data) {
      if (!wanted.has(log.exerciseId)) continue
      const sets = log.sets
        .filter((s) => s && s.status !== 'skipped' && (s.reps ?? 0) > 0)
        .map((s) => ({ weightKg: s!.weightKg ?? 0, reps: s!.reps ?? 0 }))
      if (sets.length) out[log.exerciseId].push({ workoutId: w.id, date: w.startedAt.toISOString(), sets })
    }
  }
  return out
}
