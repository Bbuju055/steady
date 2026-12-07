/**
 * The voice engine: the API's own messages to the person (workout complete, plan rollback,
 * session recommendations), written from templates under one set of voice rules.
 *
 * USAGE:
 *   import { voice } from './services/voice'
 *
 *   const message = voice.generate('workout_complete', {
 *     duration: 42,
 *     insight: "Heavier squats than last week."
 *   })
 *
 * THE FIVE PRINCIPLES:
 * 1. Prescribe with Warmth — Give clear answers, acknowledge tradeoffs
 * 2. Reframe, Don't Summarize — Don't tell them what they already know
 * 3. Restraint — One true thing, not five observations
 * 4. Build Memory — Reference past sessions, patterns, history
 * 5. No Decoration — Warmth through honesty, not adjectives
 *
 * THE THREE MODES:
 * - Directive: Clear, confident, warm. "Here's what I'd do."
 * - Conspiratorial: Noticing patterns together. "We're figuring this out."
 * - Playful: Light moments, rest days. Body has opinions.
 */

import {
  TEMPLATES,
  getRandomVariant,
  type TemplateMoment,
  type Template,
} from './templates'

import {
  selectMode,
  type VoiceMode,
  MODES,
} from './modes'

import {
  checkForBannedPhrases,
  assertNoBannedPhrases,
  ALL_BANNED_PHRASES,
} from './banned'

import {
  generateInsight,
  generateExerciseMemory,
  generateWeekOpening,
  generateWeekClosing,
  type UserHistory,
  type MemoryInsight,
} from './memory'

export interface VoiceContext {
  history?: UserHistory

  placeholders?: Record<string, string | number>

  forceMode?: VoiceMode

  strictMode?: boolean
}

export interface GeneratedMessage {
  text: string
  mode: VoiceMode
  moment: TemplateMoment
  hadBannedPhrase?: string // Only in non-strict mode
}

class VoiceEngine {
  private strictMode: boolean = process.env.NODE_ENV === 'development'

  generate(moment: TemplateMoment, context: VoiceContext = {}): GeneratedMessage {
    const template = TEMPLATES[moment]

    if (!template) {
      throw new Error(`Unknown moment: ${moment}`)
    }

    const mode = context.forceMode || template.mode

    let text = getRandomVariant(moment)

    if (context.placeholders) {
      text = this.interpolate(text, context.placeholders)
    }

    if (context.history && text.includes('{{insight}}')) {
      const insight = generateInsight(context.history)
      text = text.replace('{{insight}}', insight?.text || '')
    }

    text = text.replace(/\{\{[^}]+\}\}/g, '').replace(/\s+/g, ' ').trim()

    const strictMode = context.strictMode ?? this.strictMode
    const bannedPhrase = checkForBannedPhrases(text)

    if (bannedPhrase) {
      if (strictMode) {
        throw new Error(`Voice violation in "${moment}": "${bannedPhrase}" is banned`)
      }
      console.warn(`Voice warning: "${bannedPhrase}" found in ${moment}`)
    }

    return {
      text,
      mode,
      moment,
      hadBannedPhrase: bannedPhrase || undefined,
    }
  }

  recommendation(params: {
    type: 'full' | 'condensed' | 'light' | 'mobility' | 'rest'
    sessionName?: string
    duration?: number
    reason?: string
    cuts?: string
    history?: UserHistory
  }): GeneratedMessage {
    const momentMap: Record<string, TemplateMoment> = {
      full: 'recommendation',
      condensed: 'recommendation_condensed',
      light: 'recommendation_light',
      mobility: 'recommendation_mobility',
      rest: 'recommendation_rest',
    }

    return this.generate(momentMap[params.type], {
      placeholders: {
        sessionName: params.sessionName || '',
        duration: params.duration || 0,
        reason: params.reason || '',
        cuts: params.cuts || '',
      },
      history: params.history,
    })
  }

  workoutComplete(params: {
    duration: number
    history?: UserHistory
  }): GeneratedMessage {
    let insight = ''
    if (params.history) {
      const memoryInsight = generateInsight(params.history)
      if (memoryInsight) {
        insight = memoryInsight.text
      }
    }

    return this.generate('workout_complete', {
      placeholders: {
        duration: params.duration,
        insight,
      },
      history: params.history,
    })
  }

  offDay(history?: UserHistory): GeneratedMessage {
    if (history) {
      const insight = generateInsight(history)
      if (insight && insight.confidence === 'high') {
        return this.generate('off_day', {
          placeholders: { insight: insight.text },
          history,
        })
      }
    }

    return this.generate('off_day', { history })
  }

  welcomeBack(params: {
    daysAway: number
    weekNumber: number
    dayNumber: number
  }): GeneratedMessage {
    return this.generate('welcome_back', {
      placeholders: {
        daysAway: params.daysAway,
        weekNumber: params.weekNumber,
        dayNumber: params.dayNumber,
      },
    })
  }

  exerciseIntro(params: {
    exerciseName: string
    muscleGroups: string
    focusCues: [string, string]
    history?: UserHistory
  }): GeneratedMessage {
    let memoryNote: string | null = null
    if (params.history) {
      memoryNote = generateExerciseMemory(params.exerciseName, params.history)
    }

    const message = this.generate('exercise_intro', {
      placeholders: {
        exerciseName: params.exerciseName,
        muscleGroups: params.muscleGroups,
        focusCue1: params.focusCues[0],
        focusCue2: params.focusCues[1],
      },
    })

    // Append memory note if we have one
    if (memoryNote) {
      message.text = `${message.text} ${memoryNote}`
    }

    return message
  }

  patternNoticed(params: {
    pattern: string
    suggestion?: string
  }): GeneratedMessage {
    return this.generate('pattern_noticed', {
      placeholders: {
        pattern: params.pattern,
        suggestion: params.suggestion || '',
      },
      forceMode: 'conspiratorial',
    })
  }

  weeklySummary(params: {
    sessionsCompleted: number
    totalSessions: number
    history: UserHistory
  }): GeneratedMessage {
    const insight = generateWeekClosing(params.history)

    return this.generate('weekly_summary', {
      placeholders: {
        sessionsCompleted: params.sessionsCompleted,
        totalSessions: params.totalSessions,
        insight,
      },
      history: params.history,
    })
  }

  skipAcknowledged(): GeneratedMessage {
    return this.generate('skip_acknowledged')
  }

  planChangeProposal(params: {
    reason: string
    summary: string
  }): GeneratedMessage {
    return this.generate('plan_change_proposal', {
      placeholders: {
        reason: params.reason,
        summary: params.summary,
      },
    })
  }

  private interpolate(text: string, placeholders: Record<string, string | number>): string {
    let result = text
    for (const [key, value] of Object.entries(placeholders)) {
      result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), String(value))
    }
    return result
  }

  checkMessage(text: string): { valid: boolean; bannedPhrase?: string } {
    const banned = checkForBannedPhrases(text)
    return {
      valid: !banned,
      bannedPhrase: banned || undefined,
    }
  }

  getMode(mode: VoiceMode) {
    return MODES[mode]
  }

  getBannedPhrases(): string[] {
    return ALL_BANNED_PHRASES
  }

  setStrictMode(enabled: boolean): void {
    this.strictMode = enabled
  }
}

export const voice = new VoiceEngine()

export {
  type TemplateMoment,
  type VoiceMode,
  type UserHistory,
  type MemoryInsight,
  type Template,
}

export {
  TEMPLATES,
  MODES,
  ALL_BANNED_PHRASES,
  checkForBannedPhrases,
  assertNoBannedPhrases,
  generateInsight,
  generateExerciseMemory,
  generateWeekOpening,
  generateWeekClosing,
  selectMode,
}
