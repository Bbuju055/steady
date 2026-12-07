/**
 * Plan Template Constants & Helpers
 *
 * Single source of truth for:
 * - Starter plan structure (sessions, exercises)
 * - Exercise classification (compound vs accessory)
 * - Starting weight logic
 *
 * TAGGED: CONFIGURABLE DEFAULTS
 * These starting weights are conservative defaults for safety.
 * Can be overridden by onboarding calibration in the future.
 */

import { ExperienceLevel, type DisplayWeightUnit } from '@prisma/client'
import { roundSuggestionKg } from '../utils/weight'

// ============================================
// STARTER PLAN TEMPLATE
// ============================================

export const STARTER_PLAN = {
  name: 'Full Body Beginner',
  description:
    "A simple full-body program for people who are new to strength training. You'll learn the main movements and build a solid foundation. 3 days a week, 4 weeks.",
  weeksTotal: 4,
  daysPerWeek: 3,
} as const

export interface SessionExerciseTemplate {
  slug: string
  sets: number
  repsMin: number
  repsMax: number
  restSeconds: number
  notes?: string
}

export interface SessionTemplate {
  name: string
  dayIndex: number
  estimatedMinutes: number
  focusAreas: string[]
  exercises: SessionExerciseTemplate[]
}

export const STARTER_SESSIONS: SessionTemplate[] = [

  {
    name: 'Lower Body A',
    dayIndex: 0,
    estimatedMinutes: 40,
    focusAreas: ['quads', 'glutes', 'hamstrings', 'chest'],
    exercises: [
      {
        slug: 'goblet-squat',
        sets: 3,
        repsMin: 8,
        repsMax: 12,
        restSeconds: 90,
        notes: 'Focus on depth. Go as low as you can with good form.',
      },
      {
        slug: 'romanian-deadlift',
        sets: 3,
        repsMin: 8,
        repsMax: 10,
        restSeconds: 90,
        notes: 'Feel the stretch in your hamstrings. No need to touch the floor.',
      },
      {
        slug: 'walking-lunge',
        sets: 2,
        repsMin: 10,
        repsMax: 12,
        restSeconds: 60,
        notes: '10-12 per leg. Take your time.',
      },
      {
        slug: 'dumbbell-bench-press',
        sets: 3,
        repsMin: 8,
        repsMax: 12,
        restSeconds: 90,
      },
      {
        slug: 'plank',
        sets: 2,
        repsMin: 30,
        repsMax: 45,
        restSeconds: 45,
        notes: 'Seconds, not reps. Hold for time.',
      },
    ],
  },

  {
    name: 'Upper Body A',
    dayIndex: 1,
    estimatedMinutes: 40,
    focusAreas: ['back', 'shoulders', 'arms', 'core'],
    exercises: [
      {
        slug: 'dumbbell-row',
        sets: 3,
        repsMin: 8,
        repsMax: 12,
        restSeconds: 90,
        notes: 'Each arm. Squeeze at the top.',
      },
      {
        slug: 'overhead-press',
        sets: 3,
        repsMin: 8,
        repsMax: 10,
        restSeconds: 90,
        notes: 'Can use dumbbells or barbell. Brace your core.',
      },
      {
        slug: 'lat-pulldown',
        sets: 3,
        repsMin: 10,
        repsMax: 12,
        restSeconds: 75,
      },
      {
        slug: 'face-pull',
        sets: 2,
        repsMin: 15,
        repsMax: 20,
        restSeconds: 45,
        notes: 'Light weight, high reps. Feel it in your upper back.',
      },
      {
        slug: 'dumbbell-curl',
        sets: 2,
        repsMin: 10,
        repsMax: 15,
        restSeconds: 45,
      },
      {
        slug: 'dead-bug',
        sets: 2,
        repsMin: 8,
        repsMax: 10,
        restSeconds: 45,
        notes: '8-10 per side. Slow and controlled.',
      },
    ],
  },

  {
    name: 'Full Body',
    dayIndex: 2,
    estimatedMinutes: 40,
    focusAreas: ['full_body', 'conditioning'],
    exercises: [
      {
        slug: 'goblet-squat',
        sets: 3,
        repsMin: 10,
        repsMax: 12,
        restSeconds: 75,
      },
      {
        slug: 'push-up',
        sets: 3,
        repsMin: 8,
        repsMax: 15,
        restSeconds: 60,
        notes: 'Do as many good ones as you can. Hands elevated if needed.',
      },
      {
        slug: 'dumbbell-row',
        sets: 3,
        repsMin: 10,
        repsMax: 12,
        restSeconds: 75,
        notes: 'Each arm.',
      },
      {
        slug: 'reverse-lunge',
        sets: 2,
        repsMin: 10,
        repsMax: 12,
        restSeconds: 60,
        notes: '10-12 per leg.',
      },
      {
        slug: 'farmer-carry',
        sets: 3,
        repsMin: 30,
        repsMax: 45,
        restSeconds: 60,
        notes:
          'Seconds, not reps. Pick a weight that challenges your grip but lets you walk with clean posture.',
      },
    ],
  },
]

/**
 * Get unique exercise slugs needed for the starter plan
 */
export function getStarterPlanSlugs(): string[] {
  const slugs = new Set<string>()
  for (const session of STARTER_SESSIONS) {
    for (const ex of session.exercises) {
      slugs.add(ex.slug)
    }
  }
  return Array.from(slugs)
}

/**
 * Compound exercises — multi-joint movements with external loading
 *
 * Note: Bodyweight compounds (push-up, bodyweight-squat) are NOT here.
 * They belong in NO_WEIGHT_EXERCISE_SLUGS since they have no suggestedWeightKg.
 */
const COMPOUND_EXERCISE_SLUGS = new Set([

  'goblet-squat',
  'romanian-deadlift',
  'dumbbell-romanian-deadlift',
  'leg-press',
  'walking-lunge',
  'reverse-lunge',

  'dumbbell-bench-press',
  'overhead-press',
  'seated-dumbbell-press',

  'dumbbell-row',
  'lat-pulldown',
  'seated-cable-row',
])

/**
 * Exercises that use no external weight or bodyweight only
 * Returns null for suggestedWeightKg
 */
const NO_WEIGHT_EXERCISE_SLUGS = new Set([
  'bodyweight-squat',
  'push-up',
  'plank',
  'dead-bug',
  'farmer-carry',
])

/**
 * Conservative starting weights by experience level
 *
 * TAGGED: CONFIGURABLE DEFAULTS — easy to adjust later
 *
 * These are intentionally low to prioritize form over load.
 * Examples for reference (equipment varies):
 * - NEVER: e.g., light dumbbells (5kg pair)
 * - A_LITTLE: e.g., moderate dumbbells or light barbell
 * - REGULARLY: e.g., moderate loading, still room for progression
 */
const STARTING_WEIGHTS_KG = {
  [ExperienceLevel.NEVER]: {
    compound: 5,
    accessory: 2.5,
  },
  [ExperienceLevel.A_LITTLE]: {
    compound: 15,
    accessory: 7.5,
  },
  [ExperienceLevel.REGULARLY]: {
    compound: 25,
    accessory: 12.5,
  },
} as const satisfies Record<ExperienceLevel, { compound: number; accessory: number }>

function getBaseWeightKg(
  exerciseSlug: string,
  experienceLevel: ExperienceLevel
): number | null {
  if (NO_WEIGHT_EXERCISE_SLUGS.has(exerciseSlug)) {
    return null
  }

  const weights = STARTING_WEIGHTS_KG[experienceLevel]
  const isCompound = COMPOUND_EXERCISE_SLUGS.has(exerciseSlug)

  return isCompound ? weights.compound : weights.accessory
}

/**
 * Get suggested weight for an exercise, rounded to plate increment
 *
 * This is the main entry point for plan assignment.
 * Encapsulates: base weight lookup + plate rounding.
 *
 * @returns weight in KG (rounded to user's plate context), or null for no-weight exercises
 */
export function getSuggestedWeightKg(
  exerciseSlug: string,
  experienceLevel: ExperienceLevel,
  displayWeightUnit: DisplayWeightUnit
): number | null {
  const baseWeight = getBaseWeightKg(exerciseSlug, experienceLevel)
  if (baseWeight === null) {
    return null
  }
  return roundSuggestionKg(baseWeight, displayWeightUnit)
}

/**
 * Check if an exercise is compound (multi-joint, externally loaded)
 */
export function isCompoundExercise(exerciseSlug: string): boolean {
  return COMPOUND_EXERCISE_SLUGS.has(exerciseSlug)
}

/**
 * Check if an exercise uses no external weight
 */
export function isNoWeightExercise(exerciseSlug: string): boolean {
  return NO_WEIGHT_EXERCISE_SLUGS.has(exerciseSlug)
}
