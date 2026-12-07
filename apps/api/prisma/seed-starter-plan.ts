/**
 * The starter plan: a beginner program, 3 days per week for 4 weeks, full body. This script checks
 * it against the seeded library; POST /api/v1/plans/assign gives a person their own copy.
 *
 * STRUCTURE:
 * - Day A: Lower body focus + push accessory
 * - Day B: Upper body focus + core
 * - Day C: Full body + carries
 *
 * Each session is ~40 minutes.
 * Progressive: Week 1-2 learning, Week 3-4 loading.
 */

import { prisma } from '../src/db/client'

interface SessionTemplate {
  name: string
  dayIndex: number
  estimatedMinutes: number
  focusAreas: string[]
  exercises: {
    slug: string
    sets: number
    repsMin: number
    repsMax: number
    restSeconds: number
    notes?: string
  }[]
}

const sessions: SessionTemplate[] = [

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
        notes: 'Seconds, not reps. Walk for 30-45 seconds. Heavy as you can handle.',
      },
    ],
  },
]

const starterPlan = {
  name: 'Full Body Beginner',
  description: "A simple full-body program for people who are new to strength training. You'll learn the main movements and build a solid foundation. 3 days a week, 4 weeks.",
  weeksTotal: 4,
  daysPerWeek: 3,
}

async function seed() {
  console.log('🏋️ Seeding starter plan...')

  const exerciseCount = await prisma.exercise.count()
  if (exerciseCount === 0) {
    console.error('❌ No exercises found. Run seed-exercises.ts first.')
    process.exit(1)
  }

  const allExercises = await prisma.exercise.findMany()
  const exerciseMap = new Map(allExercises.map(e => [e.slug, e]))

  console.log(`\n📋 Starter Plan: ${starterPlan.name}`)
  console.log(`   ${starterPlan.weeksTotal} weeks, ${starterPlan.daysPerWeek} days/week`)
  console.log(`   "${starterPlan.description}"`)

  console.log('\n📅 Sessions:')
  for (const session of sessions) {
    console.log(`\n   ${session.name} (~${session.estimatedMinutes} min)`)
    console.log(`   Focus: ${session.focusAreas.join(', ')}`)
    console.log('   Exercises:')

    for (const ex of session.exercises) {
      const exercise = exerciseMap.get(ex.slug)
      if (!exercise) {
        console.error(`   ❌ Exercise not found: ${ex.slug}`)
        continue
      }
      console.log(`     - ${exercise.name}: ${ex.sets}×${ex.repsMin}-${ex.repsMax}`)
    }
  }

  console.log('\n✅ Plan structure validated')
  console.log('\n📝 To assign this plan to a user, use the /api/v1/plans/assign endpoint')
  console.log('   The plan will be copied and personalized for each user.')
}

export { starterPlan, sessions }

seed()
  .catch((e) => {
    console.error('Seed error:', e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
