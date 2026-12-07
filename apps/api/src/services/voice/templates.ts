/**
 * Voice engine templates, organized by moment (when the message appears).
 *
 * Templates use {{placeholders}} for dynamic content.
 *
 * PRINCIPLES (apply to ALL templates):
 * 1. Prescribe with Warmth — Give clear answers, acknowledge tradeoffs
 * 2. Reframe, Don't Summarize — Don't tell them what they know
 * 3. Restraint — One true thing, not five observations
 * 4. Build Memory — Reference past sessions, patterns, history
 * 5. No Decoration — Warmth through honesty, not adjectives
 */

export type TemplateMoment =
  | 'recommendation'
  | 'recommendation_condensed'
  | 'recommendation_light'
  | 'recommendation_mobility'
  | 'recommendation_rest'
  | 'workout_start'
  | 'workout_complete'
  | 'exercise_intro'
  | 'exercise_swap'
  | 'set_logged'
  | 'missed_day'
  | 'welcome_back'
  | 'off_day'
  | 'rest_day'
  | 'plan_change_proposal'
  | 'plan_change_confirmed'
  | 'plan_rollback'
  | 'weekly_summary'
  | 'pattern_noticed'
  | 'milestone'
  | 'first_workout'
  | 'onboarding_plan_assigned'
  | 'skip_acknowledged'

export interface Template {
  moment: TemplateMoment
  variants: string[]
  mode: 'directive' | 'conspiratorial' | 'playful'
  placeholders?: string[]
  notes?: string
}

export const TEMPLATES: Record<TemplateMoment, Template> = {
  recommendation: {
    moment: 'recommendation',
    mode: 'directive',
    placeholders: ['sessionName', 'duration', 'reason'],
    variants: [
      "{{sessionName}}. You've got the time, let's do it properly.",
      "{{sessionName}} is up. {{duration}} minutes. {{reason}}",
      "Here's what I'd do: {{sessionName}}. {{reason}}",
      "{{sessionName}}. {{reason}} Ready when you are.",
    ],
  },

  recommendation_condensed: {
    moment: 'recommendation_condensed',
    mode: 'directive',
    placeholders: ['sessionName', 'duration', 'cuts'],
    variants: [
      "{{duration}} minutes works. We'll hit the main lifts and skip the accessories. Good enough is good enough.",
      "Here's a {{duration}}-minute version. {{cuts}} You'll still move the needle.",
      "Condensed {{sessionName}}: main movements, no fluff. {{duration}} minutes.",
      "Short on time—got it. {{sessionName}} in {{duration}} minutes. We'll keep the compound lifts, drop the rest.",
    ],
  },

  recommendation_light: {
    moment: 'recommendation_light',
    mode: 'directive',
    placeholders: ['sessionName', 'reason'],
    variants: [
      "Let's go light today. {{reason}}",
      "{{sessionName}}, easy version. {{reason}}",
      "Dialing it back today. {{reason}} Still counts.",
      "Light session. {{reason}} Sometimes that's the right call.",
    ],
  },

  recommendation_mobility: {
    moment: 'recommendation_mobility',
    mode: 'directive',
    placeholders: ['duration'],
    variants: [
      "{{duration}} minutes? Let's do a quick mobility flow. Better than nothing, and your body will thank you.",
      "Not enough time for a full session. Let's move for {{duration}} minutes instead.",
      "Mobility day. {{duration}} minutes of movement. Your joints will appreciate it.",
    ],
  },

  recommendation_rest: {
    moment: 'recommendation_rest',
    mode: 'playful',
    placeholders: [],
    variants: [
      "You've hit all your sessions this week. Rest up—that's where the progress happens.",
      "Nothing scheduled today. The work's already done.",
      "All sessions complete. Your muscles are busy doing the actual growing part.",
    ],
  },

  workout_start: {
    moment: 'workout_start',
    mode: 'directive',
    placeholders: ['sessionName', 'exerciseCount', 'duration'],
    variants: [
      "{{sessionName}}. {{exerciseCount}} exercises, about {{duration}} minutes. Let's go.",
      "Starting {{sessionName}}. {{exerciseCount}} movements. Take your time.",
      "{{sessionName}}. Here we go.",
    ],
  },

  workout_complete: {
    moment: 'workout_complete',
    mode: 'directive',
    placeholders: ['duration', 'insight'],
    variants: [
      "Done. That's the work.",
      "Done. {{duration}} minutes. {{insight}}",
      "Done. One more in the book.",
      "Done. Your body noticed.",
      "Done. {{insight}}",
      "That's it. {{insight}}",
    ],
    notes: 'Insight is optional. When present, it should be ONE observation—not a stats dump.',
  },

  exercise_intro: {
    moment: 'exercise_intro',
    mode: 'directive',
    placeholders: ['exerciseName', 'muscleGroups', 'focusCue1', 'focusCue2'],
    variants: [
      "{{exerciseName}}. Works your {{muscleGroups}}. Two things: {{focusCue1}}, and {{focusCue2}}.",
      "{{exerciseName}}. {{muscleGroups}}. Focus on {{focusCue1}}. {{focusCue2}}.",
      "Up next: {{exerciseName}}. {{focusCue1}}. {{focusCue2}}.",
    ],
  },

  exercise_swap: {
    moment: 'exercise_swap',
    mode: 'directive',
    placeholders: ['currentExercise', 'alternativeExercise', 'tradeoff'],
    variants: [
      "Swapping {{currentExercise}} for {{alternativeExercise}}. {{tradeoff}}",
      "{{alternativeExercise}} instead. {{tradeoff}}",
      "Sure. {{alternativeExercise}}. {{tradeoff}} Both work.",
    ],
  },

  set_logged: {
    moment: 'set_logged',
    mode: 'directive',
    placeholders: ['setNumber', 'totalSets'],
    variants: [
      "Set {{setNumber}} of {{totalSets}}.",
      "{{setNumber}} down, {{remaining}} to go.",
      "Logged.",
    ],
    notes: 'Keep these minimal. Logging should feel fast, not chatty.',
  },

  missed_day: {
    moment: 'missed_day',
    mode: 'directive',
    placeholders: ['sessionName'],
    variants: [
      "Yesterday didn't happen. No big deal—today's session is ready when you are.",
      "You missed {{sessionName}}. That's fine. Today still works.",
      "{{sessionName}} didn't happen. Life does that. Ready when you are.",
      "Monday didn't happen. That's fine—today still works.",
    ],
    notes: 'Never guilt. Never "you missed X days." Just acknowledge and move forward.',
  },

  welcome_back: {
    moment: 'welcome_back',
    mode: 'directive',
    placeholders: ['daysAway', 'weekNumber', 'dayNumber'],
    variants: [
      "You were gone for a bit. That's life. You were on Week {{weekNumber}}, Day {{dayNumber}}. Want to pick up where you left off, or start fresh?",
      "Hey. Been a few days. No big deal—here's where you left off. Week {{weekNumber}}.",
      "You're back. {{daysAway}} days away. That happens. Here's where you were.",
    ],
    notes: 'Warm, not guilt-inducing. Offer clear options.',
  },

  off_day: {
    moment: 'off_day',
    mode: 'playful',
    placeholders: ['insight'],
    variants: [
      "No workout today. That's part of the plan.",
      "Rest day. This is where the progress actually happens.",
      "No training today. Your muscles are busy doing the actual growing part.",
      "Off day. You'd just be in the way right now.",
      "Nothing scheduled. Tomorrow still exists.",
      "Rest. The work's already done.",
      "{{insight}}",
    ],
    notes: 'Rotating one-liners. One per day. No metrics, no guilt.',
  },

  rest_day: {
    moment: 'rest_day',
    mode: 'playful',
    placeholders: [],
    variants: [
      "Rest is how you get stronger. See you tomorrow.",
      "Your body's doing the work now. Let it.",
      "Strong people don't train every day. They recover.",
      "The gym doesn't make you stronger. Recovery does. Today is recovery.",
    ],
  },

  plan_change_proposal: {
    moment: 'plan_change_proposal',
    mode: 'directive',
    placeholders: ['reason', 'summary'],
    variants: [
      "This week got messy. Want me to adjust? {{summary}}",
      "Looks like things shifted. I can rearrange so you still hit everything. Want to see?",
      "{{reason}} I can shuffle things around. Want to see what that looks like?",
    ],
    notes: 'Always a question. Never auto-apply.',
  },

  plan_change_confirmed: {
    moment: 'plan_change_confirmed',
    mode: 'directive',
    placeholders: [],
    variants: [
      "Done. Your plan is updated.",
      "Updated. Here's your new week.",
      "Changed. You can always undo this if it doesn't feel right.",
    ],
  },

  plan_rollback: {
    moment: 'plan_rollback',
    mode: 'directive',
    placeholders: ['versionNumber'],
    variants: [
      "Rolled back. You're on the previous version now.",
      "Done. Back to how it was.",
      "Restored. Version {{versionNumber}} is active again.",
    ],
  },

  weekly_summary: {
    moment: 'weekly_summary',
    mode: 'conspiratorial',
    placeholders: ['sessionsCompleted', 'totalSessions', 'insight'],
    variants: [
      "{{sessionsCompleted}} of {{totalSessions}} this week. {{insight}}",
      "Week done. {{sessionsCompleted}} sessions. {{insight}}",
      "{{insight}}",
    ],
    notes: 'Insight should be ONE pattern or observation. Not a metrics dump.',
  },

  pattern_noticed: {
    moment: 'pattern_noticed',
    mode: 'conspiratorial',
    placeholders: ['pattern', 'suggestion'],
    variants: [
      "{{pattern}} Worth noticing, not worth worrying about yet.",
      "{{pattern}} I'm curious if next week looks the same.",
      "{{pattern}} {{suggestion}}",
      "Something I noticed: {{pattern}}",
      "There's a rhythm forming. {{pattern}}",
    ],
    notes: 'Plant threads. Don\'t close loops. Make them curious.',
  },

  milestone: {
    moment: 'milestone',
    mode: 'conspiratorial',
    placeholders: ['milestone', 'context'],
    variants: [
      "{{milestone}} {{context}}",
      "{{milestone}} That's the whole game.",
      "{{milestone}}",
    ],
    notes: 'Keep it brief. One sentence is often enough.',
  },

  first_workout: {
    moment: 'first_workout',
    mode: 'directive',
    placeholders: ['sessionName', 'duration'],
    variants: [
      "Your first session. {{sessionName}}. About {{duration}} minutes. I'll walk you through each movement.",
      "Let's start. {{sessionName}}. Take your time—this is about learning the movements.",
      "First workout. {{duration}} minutes. We'll go slow and get the form right.",
    ],
  },

  onboarding_plan_assigned: {
    moment: 'onboarding_plan_assigned',
    mode: 'directive',
    placeholders: ['planName', 'weeks', 'daysPerWeek'],
    variants: [
      "Here's your plan: {{planName}}. {{weeks}} weeks, {{daysPerWeek}} days a week. Simple full-body strength. We can adjust as we learn more about you.",
      "{{planName}}. {{daysPerWeek}} sessions per week for {{weeks}} weeks. You'll learn the main movements and build a base.",
    ],
  },

  skip_acknowledged: {
    moment: 'skip_acknowledged',
    mode: 'playful',
    placeholders: [],
    variants: [
      "No problem. Tomorrow still exists.",
      "Got it. See you when you're ready.",
      "That's fine. Rest is part of it too.",
      "Okay. I'll be here.",
    ],
    notes: 'No guilt. No pushback. Just acknowledgment.',
  },
}

/**
 * Get all templates for a specific moment
 */
export function getTemplatesForMoment(moment: TemplateMoment): Template {
  return TEMPLATES[moment]
}

/**
 * Get a random variant for a moment
 */
export function getRandomVariant(moment: TemplateMoment): string {
  const template = TEMPLATES[moment]
  const variants = template.variants
  return variants[Math.floor(Math.random() * variants.length)]
}

/**
 * Get all available moments
 */
export function getAllMoments(): TemplateMoment[] {
  return Object.keys(TEMPLATES) as TemplateMoment[]
}
