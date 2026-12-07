/**
 * The decision engine: answers "I have X minutes, what should I do?" for a session.
 *
 * Rules, not AI, so it is predictable and fast. Its messages come from the voice engine.
 */

import { prisma } from '../db/client'
import { voice, type UserHistory } from './voice'
import type { EnergyLevel, WorkoutLog } from '@prisma/client'

export interface DecisionInput {
  userId: string
  timeAvailable: number
  energyLevel?: EnergyLevel
}

export interface Recommendation {
  type: 'full_session' | 'condensed_session' | 'light_session' | 'mobility' | 'rest' | 'welcome_back'
  sessionId?: string
  sessionName?: string
  estimatedMinutes: number
  rationale: string
  alternatives?: AlternativeRecommendation[]
}

export interface AlternativeRecommendation {
  type: Recommendation['type']
  sessionId?: string
  sessionName?: string
  estimatedMinutes: number
  tradeoff: string
}

interface UserContext {
  userId: string
  activePlan: {
    id: string
    currentWeek: number
    daysPerWeek: number
    sessions: Array<{
      id: string
      name: string
      dayIndex: number
      estimatedMinutes: number
    }>
  } | null
  recentLogs: WorkoutLog[]
  daysSinceLastWorkout: number
  completedThisWeek: string[]
  voiceHistory: UserHistory
}

export async function getRecommendation(input: DecisionInput): Promise<Recommendation> {
  const context = await getUserContext(input.userId)

  if (!context.activePlan) {
    return {
      type: 'rest',
      estimatedMinutes: 0,
      rationale: "You don't have an active plan yet. Let's get you set up.",
    }
  }

  if (context.daysSinceLastWorkout >= 3) {
    return buildWelcomeBackRecommendation(context)
  }

  if (input.timeAvailable < 15) {
    const message = voice.recommendation({
      type: 'mobility',
      duration: 10,
      history: context.voiceHistory,
    })

    return {
      type: 'mobility',
      estimatedMinutes: 10,
      rationale: message.text,
    }
  }

  const nextSession = getNextSession(context)

  if (!nextSession) {
    const message = voice.recommendation({
      type: 'rest',
      history: context.voiceHistory,
    })

    return {
      type: 'rest',
      estimatedMinutes: 0,
      rationale: message.text,
    }
  }

  return buildSessionRecommendation(nextSession, input, context)
}

async function getUserContext(userId: string): Promise<UserContext> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      plans: {
        where: { isActive: true },
        include: {
          sessions: {
            orderBy: { dayIndex: 'asc' },
          },
        },
        take: 1,
      },
      workoutLogs: {
        orderBy: { startedAt: 'desc' },
        take: 30,
      },
    },
  })

  if (!user) {
    throw new Error('User not found')
  }

  const activePlan = user.plans[0] || null
  const recentLogs = user.workoutLogs

  let daysSinceLastWorkout = 999
  if (recentLogs.length > 0 && recentLogs[0].completedAt) {
    const lastWorkout = new Date(recentLogs[0].completedAt)
    const now = new Date()
    daysSinceLastWorkout = Math.floor((now.getTime() - lastWorkout.getTime()) / (1000 * 60 * 60 * 24))
  }

  const startOfWeek = getStartOfWeek(new Date())
  const completedThisWeek = recentLogs
    .filter(log => log.completedAt && new Date(log.completedAt) >= startOfWeek)
    .map(log => log.sessionId)

  const voiceHistory = buildVoiceHistory(recentLogs, activePlan, completedThisWeek.length)

  return {
    userId,
    activePlan: activePlan ? {
      id: activePlan.id,
      currentWeek: activePlan.currentWeek,
      daysPerWeek: activePlan.daysPerWeek,
      sessions: activePlan.sessions.map(s => ({
        id: s.id,
        name: s.name,
        dayIndex: s.dayIndex,
        estimatedMinutes: s.estimatedMinutes,
      })),
    } : null,
    recentLogs,
    daysSinceLastWorkout,
    completedThisWeek,
    voiceHistory,
  }
}

function buildVoiceHistory(
  logs: WorkoutLog[],
  plan: { currentWeek: number; daysPerWeek: number } | null,
  sessionsThisWeek: number
): UserHistory {
  const totalWorkouts = logs.filter(l => l.completedAt).length

  let consecutiveWeeksHitTarget = 0
  if (plan) {
    const totalWeeks = plan.currentWeek
    const avgPerWeek = totalWorkouts / Math.max(totalWeeks, 1)
    if (avgPerWeek >= plan.daysPerWeek * 0.8) {
      consecutiveWeeksHitTarget = Math.min(totalWeeks, 3)
    }
  }

  const completedLogs = logs.filter(l => l.completedAt && l.startedAt)
  const totalDuration = completedLogs.reduce((sum, log) => {
    const duration = (new Date(log.completedAt!).getTime() - new Date(log.startedAt).getTime()) / 1000 / 60
    return sum + duration
  }, 0)
  const averageSessionDuration = completedLogs.length > 0 ? totalDuration / completedLogs.length : 0

  let daysSinceLastWorkout = 999
  if (logs.length > 0 && logs[0].completedAt) {
    const lastWorkout = new Date(logs[0].completedAt)
    daysSinceLastWorkout = Math.floor((Date.now() - lastWorkout.getTime()) / (1000 * 60 * 60 * 24))
  }

  return {
    totalWorkouts,
    totalWeeks: plan?.currentWeek || 0,
    currentStreak: consecutiveWeeksHitTarget,
    sessionsThisWeek,
    targetSessionsPerWeek: plan?.daysPerWeek || 3,
    consecutiveWeeksHitTarget,
    missedDaysThisWeek: [],
    skippedFridays: 0,
    exerciseHistory: {},
    daysSinceLastWorkout,
    averageSessionDuration,
  }
}

function buildWelcomeBackRecommendation(context: UserContext): Recommendation {
  const message = voice.welcomeBack({
    daysAway: context.daysSinceLastWorkout,
    weekNumber: context.activePlan?.currentWeek || 1,
    dayNumber: context.completedThisWeek.length + 1,
  })

  return {
    type: 'welcome_back',
    estimatedMinutes: 0,
    rationale: message.text,
  }
}

function getNextSession(context: UserContext): { id: string; name: string; estimatedMinutes: number } | null {
  if (!context.activePlan) return null

  for (const session of context.activePlan.sessions) {
    if (!context.completedThisWeek.includes(session.id)) {
      return session
    }
  }

  return null
}

function buildSessionRecommendation(
  session: { id: string; name: string; estimatedMinutes: number },
  input: DecisionInput,
  context: UserContext
): Recommendation {
  const { timeAvailable, energyLevel } = input
  const trainedYesterday = context.daysSinceLastWorkout === 1

  if (timeAvailable >= session.estimatedMinutes) {
    if (energyLevel === 'LOW') {
      const message = voice.recommendation({
        type: 'light',
        sessionName: session.name,
        reason: "Energy's low, so we'll keep the intensity moderate. Show up, do the work, go home.",
        history: context.voiceHistory,
      })

      return {
        type: 'full_session',
        sessionId: session.id,
        sessionName: session.name,
        estimatedMinutes: session.estimatedMinutes,
        rationale: message.text,
        alternatives: [
          {
            type: 'light_session',
            sessionId: session.id,
            sessionName: `${session.name} (Light)`,
            estimatedMinutes: Math.round(session.estimatedMinutes * 0.6),
            tradeoff: "Fewer sets, same movements. Sometimes that's the right call.",
          },
        ],
      }
    }

    const message = voice.recommendation({
      type: 'full',
      sessionName: session.name,
      duration: session.estimatedMinutes,
      history: context.voiceHistory,
    })

    return {
      type: 'full_session',
      sessionId: session.id,
      sessionName: session.name,
      estimatedMinutes: session.estimatedMinutes,
      rationale: message.text,
    }
  }

  if (timeAvailable >= 20) {
    if (trainedYesterday) {
      const message = voice.recommendation({
        type: 'light',
        sessionName: session.name,
        reason: "You trained yesterday, so let's keep it light. Main movements only.",
        history: context.voiceHistory,
      })

      return {
        type: 'light_session',
        sessionId: session.id,
        sessionName: `${session.name} (Light)`,
        estimatedMinutes: timeAvailable,
        rationale: message.text,
        alternatives: [
          {
            type: 'mobility',
            estimatedMinutes: 15,
            tradeoff: "Or just do mobility. Back-to-back hard days aren't always smart.",
          },
        ],
      }
    }

    const message = voice.recommendation({
      type: 'condensed',
      sessionName: session.name,
      duration: timeAvailable,
      cuts: "We'll hit the main lifts and skip the accessories.",
      history: context.voiceHistory,
    })

    return {
      type: 'condensed_session',
      sessionId: session.id,
      sessionName: `${session.name} (Condensed)`,
      estimatedMinutes: timeAvailable,
      rationale: message.text,
      alternatives: [
        {
          type: 'full_session',
          sessionId: session.id,
          sessionName: session.name,
          estimatedMinutes: session.estimatedMinutes,
          tradeoff: `The full session is ${session.estimatedMinutes} minutes if you can swing it.`,
        },
      ],
    }
  }

  const message = voice.recommendation({
    type: 'mobility',
    duration: timeAvailable,
    history: context.voiceHistory,
  })

  return {
    type: 'mobility',
    estimatedMinutes: timeAvailable,
    rationale: message.text,
  }
}

function getStartOfWeek(date: Date): Date {
  const d = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  d.setDate(diff)
  d.setHours(0, 0, 0, 0)
  return d
}
