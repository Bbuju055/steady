/**
 * Voice engine memory: short insights from the person's own history, so messages refer back
 * to earlier sessions instead of repeating themselves.
 */

export interface UserHistory {
  totalWorkouts: number
  totalWeeks: number

  currentStreak: number

  sessionsThisWeek: number
  targetSessionsPerWeek: number

  consecutiveWeeksHitTarget: number
  missedDaysThisWeek: string[]
  skippedFridays: number

  exerciseHistory: Record<string, {
    timesPerformed: number
    lastWeight?: number
    firstWeight?: number
    lastFeeling?: 'EASY' | 'RIGHT' | 'HARD'
  }>

  daysSinceLastWorkout: number
  averageSessionDuration: number
  preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening'

  justHitMilestone?: {
    type: 'first_workout' | 'one_week' | 'one_month' | 'ten_workouts' | 'twenty_workouts' | 'weight_increase'
    detail?: string
  }
}

export interface MemoryInsight {
  text: string
  type: 'pattern' | 'milestone' | 'progress' | 'callback' | 'encouragement'
  confidence: 'high' | 'medium' | 'low'
}

/**
 * Generate a contextual insight based on user history
 * Returns null if no meaningful insight is available
 */
export function generateInsight(history: UserHistory): MemoryInsight | null {
  const milestone = checkMilestones(history)
  if (milestone) return milestone

  const pattern = checkPatterns(history)
  if (pattern) return pattern

  const progress = checkProgress(history)
  if (progress) return progress

  const callback = generateCallback(history)
  if (callback) return callback

  return null
}

function checkMilestones(history: UserHistory): MemoryInsight | null {
  if (history.justHitMilestone) {
    const { type, detail } = history.justHitMilestone

    switch (type) {
      case 'first_workout':
        return {
          text: "First one done. That's the hardest part.",
          type: 'milestone',
          confidence: 'high',
        }

      case 'one_week':
        return {
          text: "One week in. You showed up. That's the whole game.",
          type: 'milestone',
          confidence: 'high',
        }

      case 'one_month':
        return {
          text: "A month of showing up. This is becoming a habit.",
          type: 'milestone',
          confidence: 'high',
        }

      case 'ten_workouts':
        return {
          text: "Ten sessions. You're not a beginner anymore.",
          type: 'milestone',
          confidence: 'high',
        }

      case 'twenty_workouts':
        return {
          text: "Twenty workouts. Something's sticking.",
          type: 'milestone',
          confidence: 'high',
        }

      case 'weight_increase':
        return {
          text: detail ? `Heavier ${detail} than last time. Your body's adapting.` : "Weight's going up. That's the point.",
          type: 'milestone',
          confidence: 'high',
        }
    }
  }

  return null
}

function checkPatterns(history: UserHistory): MemoryInsight | null {
  if (history.skippedFridays >= 3) {
    return {
      text: "You've skipped Friday three weeks running. I don't think Friday's your day.",
      type: 'pattern',
      confidence: 'high',
    }
  }

  if (history.consecutiveWeeksHitTarget >= 3) {
    return {
      text: `${history.consecutiveWeeksHitTarget} weeks in a row hitting your target. There's a rhythm forming.`,
      type: 'pattern',
      confidence: 'high',
    }
  }

  if (history.preferredTimeOfDay && history.totalWorkouts >= 5) {
    const timeMap = {
      morning: 'mornings',
      afternoon: 'afternoons',
      evening: 'evenings',
    }
    return {
      text: `You're becoming a ${timeMap[history.preferredTimeOfDay]} person. Noted.`,
      type: 'pattern',
      confidence: 'medium',
    }
  }

  return null
}

function checkProgress(history: UserHistory): MemoryInsight | null {
  if (history.sessionsThisWeek === history.targetSessionsPerWeek) {
    return {
      text: `${history.sessionsThisWeek} sessions this week. Target hit.`,
      type: 'progress',
      confidence: 'high',
    }
  }

  if (history.sessionsThisWeek > 0 && history.sessionsThisWeek < history.targetSessionsPerWeek) {
    const remaining = history.targetSessionsPerWeek - history.sessionsThisWeek
    return {
      text: `${history.sessionsThisWeek} down, ${remaining} to go this week.`,
      type: 'progress',
      confidence: 'high',
    }
  }

  if (history.totalWorkouts > 0 && history.totalWorkouts % 5 === 0) {
    return {
      text: `${history.totalWorkouts} workouts total. Consistency beats intensity.`,
      type: 'progress',
      confidence: 'medium',
    }
  }

  return null
}

function generateCallback(history: UserHistory): MemoryInsight | null {
  for (const [exercise, data] of Object.entries(history.exerciseHistory)) {
    if (data.timesPerformed >= 5 && data.firstWeight && data.lastWeight) {
      if (data.lastWeight > data.firstWeight) {
        return {
          text: `${exercise}: started at ${data.firstWeight}lbs, now at ${data.lastWeight}lbs. Your body figured it out.`,
          type: 'callback',
          confidence: 'high',
        }
      }
    }

    if (data.timesPerformed >= 3 && data.lastFeeling === 'EASY') {
      return {
        text: `Last time ${exercise} felt easy. Might be time to add weight.`,
        type: 'callback',
        confidence: 'medium',
      }
    }
  }

  if (history.totalWeeks >= 4) {
    return {
      text: `Week ${history.totalWeeks}. Remember when this felt new?`,
      type: 'callback',
      confidence: 'low',
    }
  }

  return null
}

/**
 * Generate exercise-specific insight
 * Used when showing an exercise the user has done before
 */
export function generateExerciseMemory(
  exerciseName: string,
  history: UserHistory
): string | null {
  const exerciseData = history.exerciseHistory[exerciseName]

  if (!exerciseData || exerciseData.timesPerformed < 2) {
    return null
  }

  if (exerciseData.timesPerformed === 2) {
    return "Second time doing this. It'll feel smoother."
  }

  if (exerciseData.timesPerformed === 3) {
    return "Third time. You're getting the groove."
  }

  if (exerciseData.timesPerformed >= 5) {
    if (exerciseData.lastWeight) {
      return `You've done this ${exerciseData.timesPerformed} times. Last time: ${exerciseData.lastWeight}lbs.`
    }
    return `You know this one. ${exerciseData.timesPerformed} times and counting.`
  }

  return null
}

/**
 * Generate a week-opening observation
 * Used at the start of a new training week
 */
export function generateWeekOpening(history: UserHistory): string {
  if (history.totalWeeks === 0) {
    return "First week. Let's see what you've got."
  }

  if (history.consecutiveWeeksHitTarget >= 2) {
    return `Week ${history.totalWeeks + 1}. You've hit your target ${history.consecutiveWeeksHitTarget} weeks straight.`
  }

  if (history.daysSinceLastWorkout >= 7) {
    return "New week. Clean slate. Let's go."
  }

  return `Week ${history.totalWeeks + 1}. Here's what's ahead.`
}

/**
 * Generate a week-closing reflection
 * Used at the end of a training week
 */
export function generateWeekClosing(history: UserHistory): string {
  const { sessionsThisWeek, targetSessionsPerWeek, consecutiveWeeksHitTarget } = history

  if (sessionsThisWeek >= targetSessionsPerWeek) {
    if (consecutiveWeeksHitTarget >= 3) {
      return `${sessionsThisWeek} sessions. ${consecutiveWeeksHitTarget} weeks in a row. Something's clicking.`
    }
    return `${sessionsThisWeek} sessions. Target hit. Rest up.`
  }

  if (sessionsThisWeek === targetSessionsPerWeek - 1) {
    return `${sessionsThisWeek} of ${targetSessionsPerWeek} this week. Close enough. Move on.`
  }

  if (sessionsThisWeek <= 1) {
    return "Rough week. It happens. Next week's waiting."
  }

  return `${sessionsThisWeek} sessions this week. Next week's a fresh start.`
}
