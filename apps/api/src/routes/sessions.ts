import { Hono } from 'hono'
import type { MiddlewareHandler, Context } from 'hono'
import { prisma } from '../db/client'
import { requireAuth, getAuthId } from '../middleware/auth'
import { roundForDisplay } from '../utils/weight'
import type { DisplayWeightUnit, Exercise } from '@prisma/client'

interface SessionExerciseWithExercise {
  id: string
  sessionId: string
  exerciseId: string
  order: number
  sets: number
  repsMin: number
  repsMax: number
  restSeconds: number
  suggestedWeightKg: number | null
  notes: string | null
  exercise: Exercise
}

interface SessionExerciseWithDisplay extends SessionExerciseWithExercise {
  displayWeight: number | null
  displayUnit: DisplayWeightUnit
}

interface SessionBase {
  id: string
  planId: string
  name: string
  dayIndex: number
  estimatedMinutes: number
  focusAreas: string[]
  createdAt: Date
  updatedAt: Date
  exercises: SessionExerciseWithExercise[]
}

interface SessionQueryResult extends SessionBase {
  plan: {
    user: {
      authId: string
      displayWeightUnit: DisplayWeightUnit
    }
  }
}

type GetSessionResult =
  | { session: SessionBase; displayWeightUnit: DisplayWeightUnit }
  | { error: string; status: 400 | 401 | 404 }

/**
 * Factory to create session routes with injectable auth middleware
 * Enables testing without real auth tokens
 */
export function createSessionRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()

  routes.use('*', auth)

  routes.get('/:id', async (c) => {
    const sessionId = c.req.param('id')

    const result = await getSessionWithOwnership(c, sessionId)
    if ('error' in result) {
      return c.json({ error: result.error }, result.status)
    }

    const { session, displayWeightUnit } = result

    const exercisesWithDisplayWeight = session.exercises.map((ex) =>
      addDisplayWeight(ex, displayWeightUnit)
    )

    return c.json({
      ...session,
      exercises: exercisesWithDisplayWeight,
    })
  })

  routes.get('/:id/condensed', async (c) => {
    const sessionId = c.req.param('id')
    const parsed = parseInt(c.req.query('minutes') || '20')
    const targetMinutes = Number.isFinite(parsed) ? parsed : 20

    const result = await getSessionWithOwnership(c, sessionId)
    if ('error' in result) {
      return c.json({ error: result.error }, result.status)
    }

    const { session, displayWeightUnit } = result

    const condensedExercises: SessionExerciseWithDisplay[] = []
    let runningTime = 0
    const timePerExercise = 8

    for (const ex of session.exercises) {
      if (runningTime + timePerExercise <= targetMinutes) {
        condensedExercises.push(addDisplayWeight(ex, displayWeightUnit))
        runningTime += timePerExercise
      }
    }

    return c.json({
      ...session,
      exercises: condensedExercises,
      estimatedMinutes: runningTime,
      isCondensed: true,
    })
  })

  routes.get('/:sessionId/exercises/:exerciseId/alternatives', async (c) => {
    const sessionId = c.req.param('sessionId')
    const exerciseId = c.req.param('exerciseId')

    const result = await getSessionWithOwnership(c, sessionId)
    if ('error' in result) {
      return c.json({ error: result.error }, result.status)
    }

    const { session } = result

    const sessionExercise = session.exercises.find((ex) => ex.exerciseId === exerciseId)
    if (!sessionExercise) {
      return c.json({ error: 'Exercise not found in this session' }, 404)
    }

    const exercise = sessionExercise.exercise

    const alternatives = await prisma.exercise.findMany({
      where: {
        id: { in: exercise.alternativeIds },
      },
    })

    return c.json({
      current: exercise,
      alternatives: alternatives.map((alt) => ({
        ...alt,
        tradeoff: generateTradeoff(exercise, alt),
      })),
    })
  })

  return routes
}

/**
 * Fetch session with ownership verification
 *
 * Verifies:
 * - User is authenticated (authId present)
 * - Session exists
 * - Session's plan belongs to authenticated user
 *
 * Returns session (without plan) + user's displayWeightUnit, or error
 */
async function getSessionWithOwnership(
  c: Context,
  sessionId: string
): Promise<GetSessionResult> {
  const authId = getAuthId(c)
  if (!authId) {
    return { error: 'Unauthorized', status: 401 }
  }

  const session = (await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      exercises: {
        orderBy: { order: 'asc' },
        include: {
          exercise: true,
        },
      },
      plan: {
        include: {
          user: {
            select: { authId: true, displayWeightUnit: true },
          },
        },
      },
    },
  })) as SessionQueryResult | null

  if (!session) {
    return { error: 'Session not found', status: 404 }
  }

  // Verify ownership (return 404 to avoid leaking existence)
  if (session.plan.user.authId !== authId) {
    return { error: 'Session not found', status: 404 }
  }

  const { plan, ...sessionWithoutPlan } = session

  return {
    session: sessionWithoutPlan,
    displayWeightUnit: plan.user.displayWeightUnit,
  }
}

function addDisplayWeight(
  ex: SessionExerciseWithExercise,
  displayUnit: DisplayWeightUnit
): SessionExerciseWithDisplay {
  const displayWeight =
    ex.suggestedWeightKg !== null
      ? roundForDisplay(ex.suggestedWeightKg, displayUnit)
      : null

  return {
    ...ex,
    displayWeight,
    displayUnit,
  }
}

function generateTradeoff(current: Exercise, alternative: Exercise): string {
  if (alternative.difficulty === 'BEGINNER' && current.difficulty !== 'BEGINNER') {
    return "This is easier to learn. Good if you're still getting the hang of things."
  }
  if (alternative.difficulty === 'ADVANCED' && current.difficulty !== 'ADVANCED') {
    return "This is harder, but great if you want more challenge."
  }
  if (alternative.equipment.length < current.equipment.length) {
    return "This needs less equipment. Useful if you're limited on what you have."
  }
  return 'Similar movement, slightly different feel. Both work.'
}

export const sessionRoutes = createSessionRoutes()
