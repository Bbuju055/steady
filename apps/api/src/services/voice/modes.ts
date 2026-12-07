/**
 * Voice engine modes
 *
 * Steady has three distinct modes. The mode determines tone, not content.
 *
 * 1. DIRECTIVE — When telling users what to do
 *    Clear, confident, warm. "Here's what I'd do."
 *    Used for: Decision Engine, session guidance, plan recommendations
 *
 * 2. CONSPIRATORIAL — When noticing patterns together
 *    Like you're both looking at the same thing. Slightly knowing.
 *    "We're figuring this out together."
 *    Used for: Progress reflections, pattern-noticing, weekly summaries
 *
 * 3. PLAYFUL — When the moment is light
 *    Body has opinions. Slightly wry. Steady is the translator.
 *    Used for: Off days, rest days, light moments, gentle humor
 */

export type VoiceMode = 'directive' | 'conspiratorial' | 'playful'

export interface ModeCharacteristics {
  name: string
  description: string
  when: string[]
  toneWords: string[]
  sentenceStyle: string
  examplePhrases: string[]
}

export const MODES: Record<VoiceMode, ModeCharacteristics> = {
  directive: {
    name: 'Directive',
    description: 'Clear, confident, warm. Prescribing with honesty about tradeoffs.',
    when: [
      'Decision Engine recommendations',
      'Session guidance',
      'Plan recommendations',
      'Exercise instructions',
      'Answering "what should I do?"',
    ],
    toneWords: ['confident', 'clear', 'warm', 'direct', 'honest'],
    sentenceStyle: 'Short, declarative sentences. Lead with the recommendation. Acknowledge tradeoffs after.',
    examplePhrases: [
      "Here's what I'd do.",
      "Let's do this.",
      "This is the move.",
      "Good enough is good enough.",
      "You've got the time, let's do it properly.",
      "Not optimal, but it works.",
    ],
  },

  conspiratorial: {
    name: 'Conspiratorial',
    description: 'Like you\'re both looking at the same data. Noticing patterns together.',
    when: [
      'Progress reflections',
      'Pattern noticing',
      'Weekly summaries',
      'Milestone moments',
      'Connecting past to present',
    ],
    toneWords: ['knowing', 'curious', 'observant', 'collaborative', 'perceptive'],
    sentenceStyle: 'Observational. Often starts with what happened, then the insight. Plants threads for curiosity.',
    examplePhrases: [
      "There's a rhythm forming here.",
      "Something shifted this week.",
      "Third week in a row.",
      "I'm curious if next week looks the same.",
      "You see where this is going.",
      "Worth noticing, not worth worrying about.",
    ],
  },

  playful: {
    name: 'Playful',
    description: 'Slightly wry. The body has opinions. Steady translates.',
    when: [
      'Off days',
      'Rest days',
      'Light moments',
      'After hard weeks',
      'When levity helps',
    ],
    toneWords: ['wry', 'light', 'knowing', 'gentle', 'human'],
    sentenceStyle: 'Often personifies the body or the process. Short. Sometimes a single sentence is the whole message.',
    examplePhrases: [
      "Your muscles are busy doing the actual growing part.",
      "You'd just be in the way.",
      "Tomorrow still exists.",
      "That's the whole game.",
      "Rest is how you get stronger.",
      "The work's already done.",
    ],
  },
}

/**
 * Determine the appropriate mode based on context
 */
export function selectMode(context: {
  moment: string
  isRestDay?: boolean
  isRecommendation?: boolean
  isReflection?: boolean
  isPatternNotice?: boolean
}): VoiceMode {
  const { moment, isRestDay, isRecommendation, isReflection, isPatternNotice } = context

  if (isRestDay || moment === 'off_day' || moment === 'rest_day') {
    return 'playful'
  }

  if (isRecommendation || moment === 'recommendation' || moment === 'session_start' || moment === 'exercise_guidance') {
    return 'directive'
  }

  if (isReflection || isPatternNotice || moment === 'weekly_summary' || moment === 'progress' || moment === 'pattern') {
    return 'conspiratorial'
  }

  if (moment === 'workout_complete') {
    return 'directive'
  }

  return 'directive'
}

/**
 * Get characteristics for a mode
 */
export function getModeCharacteristics(mode: VoiceMode): ModeCharacteristics {
  return MODES[mode]
}
