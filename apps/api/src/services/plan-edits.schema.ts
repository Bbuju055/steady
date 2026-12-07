import { z } from 'zod'
import type { PlanEdit } from './plan-edits'

// Shape checks only. Range and consistency rules live in applyPlanEdits so the phone and
// the server enforce exactly the same ones.

const weekday = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)])
const id = z.string().min(1).max(64)
const text = z.string().max(4000)
const int = z.number().int()

export const planEdit = z.discriminatedUnion('type', [
  z.object({ type: z.literal('plan.update'), name: text.optional(), goal: text.nullable().optional() }).strict(),
  z
    .object({
      type: z.literal('schedule.set'),
      mode: z.enum(['FIXED', 'ROTATION']),
      weekStartsOn: weekday,
      trainingDays: z.array(weekday).max(7).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.update'),
      sessionId: id,
      name: text.optional(),
      subtitle: text.nullable().optional(),
      note: text.nullable().optional(),
    })
    .strict(),
  z.object({ type: z.literal('session.move'), sessionId: id, weekday, weekOf: z.string().max(10).optional() }).strict(),
  z.object({ type: z.literal('session.reorder'), orderedIds: z.array(id).max(14) }).strict(),
  z
    .object({
      type: z.literal('week.arrange'),
      weekOf: z.string().max(10),
      moves: z.array(z.object({ sessionId: id, weekday, from: z.string().max(10).optional() }).strict()).max(14),
      skips: z.array(z.object({ sessionId: id, reason: z.string().max(200).optional() }).strict()).max(14),
    })
    .strict(),
  z
    .object({
      type: z.literal('exercise.update'),
      sessionExerciseId: id,
      customName: text.nullable().optional(),
      sets: int.optional(),
      repsMin: int.optional(),
      repsMax: int.optional(),
      restSeconds: int.optional(),
      notes: text.nullable().optional(),
      perSide: z.boolean().optional(),
      amrap: z.boolean().optional(),
      warmupSets: int.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('exercise.add'),
      sessionId: id,
      exerciseId: id,
      sets: int,
      repsMin: int,
      repsMax: int,
      restSeconds: int,
      customName: text.optional(),
      warmupSets: int.optional(),
    })
    .strict(),
  z.object({ type: z.literal('exercise.remove'), sessionExerciseId: id }).strict(),
  z.object({ type: z.literal('exercise.reorder'), sessionId: id, orderedIds: z.array(id).max(60) }).strict(),
  z.object({ type: z.literal('exercise.swap'), sessionExerciseId: id, exerciseId: id, customName: text.optional() }).strict(),
  z.object({ type: z.literal('exercise.superset'), sessionId: id, sessionExerciseIds: z.array(id).min(2).max(8) }).strict(),
  z.object({ type: z.literal('exercise.unsuperset'), sessionExerciseId: id }).strict(),
])

export const planEditRequest = z
  .object({
    baseVersion: int.positive(),
    edits: z.array(planEdit).min(1).max(50),
    idempotencyKey: z.string().min(8).max(128),
  })
  .strict()

export type PlanEditRequest = z.infer<typeof planEditRequest>

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const schemaMatchesType: Same<z.infer<typeof planEdit>, PlanEdit> = true
void schemaMatchesType
