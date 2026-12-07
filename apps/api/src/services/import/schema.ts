import { z } from 'zod/v4'

/**
 * ParsedProgram is the contract between the parsers (rules or Claude) and the rest of
 * the import pipeline. Optional values are `nullable` rather than `optional` so the same
 * schema works as a structured-output format.
 */

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

export const parsedExerciseSchema = z.object({
  name: z.string().describe('Exercise name as written, without equipment options in parentheses'),
  section: z.string().nullable().describe('Block label inside the session, e.g. "Chest" or "Core"'),
  sets: z.number().int().describe('Number of working sets'),
  repsMin: z.number().int().describe('Lowest rep target. 0 when the target is max reps'),
  repsMax: z.number().int().describe('Highest rep target. Equal to repsMin for a fixed target. 0 when max reps'),
  perSide: z.boolean().describe('True for "/ side", "/ leg", "/ arm", "each"'),
  amrap: z.boolean().describe('True for "max reps" or "AMRAP"'),
  restSeconds: z.number().int().nullable(),
  notes: z.string().nullable().describe("The author's coaching note for this exercise"),
  alternatives: z
    .array(z.string())
    .describe('Other exercises the author allows in this slot, e.g. "Pull-Ups or Lat Pulldown" -> ["Lat Pulldown"]'),
  equipmentOptions: z
    .array(z.string())
    .describe('Equipment choices written in parentheses, e.g. "(BB or DB)" -> ["barbell","dumbbell"]'),
  sourceText: z.string().describe('The original row text, verbatim'),
})

export const parsedSessionSchema = z.object({
  name: z.string().describe('e.g. "Push" or "Legs: Heavy Compounds"'),
  dayNumber: z.number().int().nullable().describe('The "Day N" label, if any'),
  weekday: z.number().int().nullable().describe('0 = Monday ... 6 = Sunday, when the plan fixes one'),
  subtitle: z.string().nullable().describe('Focus line, e.g. "Chest, Shoulders, Triceps"'),
  estimatedMinutes: z.number().int().nullable(),
  note: z.string().nullable().describe("The author's session note"),
  exercises: z.array(parsedExerciseSchema),
  supersets: z
    .array(z.array(z.string()))
    .describe('Groups of exercise names the author suggests doing back to back'),
  swaps: z
    .array(z.object({ from: z.string(), to: z.string(), when: z.string().nullable() }))
    .describe('Conditional swaps, e.g. "swap overhead press for landmine press if shoulders feel rough"'),
})

export const progressionSchema = z.object({
  kind: z.enum(['double_progression', 'linear', 'custom']),
  incrementLbCompound: z.number().nullable(),
  incrementLbIsolation: z.number().nullable(),
  stallWeeks: z.number().int().nullable().describe('Weeks without progress before swapping the variation'),
  rules: z.array(z.string()).describe('Each rule, verbatim'),
})

export const milestoneSchema = z.object({
  weekStart: z.number().int(),
  weekEnd: z.number().int(),
  text: z.string(),
})

export const guidanceSchema = z.object({
  warmup: z.array(z.string()).describe('Warm-up steps in order'),
  dailyTargets: z.array(z.object({ label: z.string(), value: z.string() })),
  supplements: z.array(z.object({ name: z.string(), dose: z.string().nullable(), note: z.string().nullable() })),
  restDayNote: z.string().nullable(),
  checkIn: z
    .object({
      everyWeeks: z.string().nullable().describe('e.g. "3–4"'),
      metrics: z.array(z.string()),
      rules: z.array(z.string()),
    })
    .nullable(),
  notes: z.array(z.object({ title: z.string(), text: z.string() })).describe('Other plan-level notes'),
})

export const parsedProgramSchema = z.object({
  name: z.string(),
  goal: z.string().nullable(),
  restWeekdays: z.array(z.number().int()).describe('0 = Monday ... 6 = Sunday'),
  sessions: z.array(parsedSessionSchema),
  progression: progressionSchema.nullable(),
  milestones: z.array(milestoneSchema),
  guidance: guidanceSchema,
})

export type ParsedExercise = z.infer<typeof parsedExerciseSchema>
export type ParsedSession = z.infer<typeof parsedSessionSchema>
export type ParsedProgram = z.infer<typeof parsedProgramSchema>
export type ParsedGuidance = z.infer<typeof guidanceSchema>

export function emptyGuidance(): ParsedGuidance {
  return { warmup: [], dailyTargets: [], supplements: [], restDayNote: null, checkIn: null, notes: [] }
}
