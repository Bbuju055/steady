import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { ServiceError } from '../services/tool-core'
import {
  getExerciseProgress,
  getOverview,
  getPlanForConnector,
  getTrainingHistory,
  listPlansForConnector,
  searchExercisesForConnector,
} from '../services/connector/read'
import { connectorPlanEdit, listConnectorProposals, newPlan, proposeChanges, proposeNewPlan } from '../services/connector/proposals'
import type { NamedPlanEdit } from '../services/custom-exercises'
import { assertCallRate } from '../services/connector/limits'
import { deletePlan, editPlanDirect, removeExercises } from '../services/connector/actions'

/**
 * Steady's tools for Claude. Seven read plans and history; two send proposals that the
 * person approves in the Steady app. Three more work only when the person set Claude to
 * Can edit (for the account or one plan): edit_plan saves changes directly, and
 * remove_exercises and delete_plan need the person's yes in the chat via a confirmation
 * step. Every direct change can be undone in the app. No tool logs workouts or deletes
 * workout history.
 */

export const SERVER_INFO = { name: 'steady', title: 'Steady', version: '1.0.0' }

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const
// Proposals change nothing until the person approves them in the app.
const PROPOSE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const

const EDIT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const
// Removes things (restorable for 30 days in the app), and only after a confirmation step.
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const

function ok(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] }
}

function fail(error: unknown): CallToolResult {
  if (error instanceof ServiceError) {
    const extra = Object.keys(error.details).length ? ` ${JSON.stringify(error.details)}` : ''
    return { isError: true, content: [{ type: 'text', text: `${error.code}: ${error.message}${extra}` }] }
  }
  if (error instanceof z.ZodError) {
    const issue = error.issues[0]
    return { isError: true, content: [{ type: 'text', text: `VALIDATION_FAILED: ${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'invalid'}` }] }
  }
  console.error('Connector tool failed', error)
  return { isError: true, content: [{ type: 'text', text: 'Steady could not finish this request because of a server problem. Try again in a minute.' }] }
}

export function createSteadyMcpServer(authId: string) {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      'Steady is a gym app. These tools read the person\'s training plans and workout history, and send plan changes or new plans that the person approves in the Steady app. ' +
      'The person decides what Claude may do, for the account and per plan; each plan from list_plans or get_plan has claudeAccess: "read" (only read), "suggest" (use the propose tools) or "edit" (edit_plan, remove_exercises and delete_plan also work). ' +
      'Before removing or deleting anything, always show the person what goes and wait for their clear yes in the chat; those tools return a confirmationId for that. ' +
      'Weights are in kg; displayWeightUnit is how the person reads them. Weekdays are numbers, 0 = Monday to 6 = Sunday.',
  })

  const run = <A>(fn: (args: A) => Promise<unknown>) => async (args: A): Promise<CallToolResult> => {
    try {
      assertCallRate(authId)
      return ok(await fn(args))
    } catch (error) {
      return fail(error)
    }
  }

  server.registerTool(
    'get_overview',
    {
      title: 'Get training overview',
      description: 'The active plan with its days and version, the next session, the last five workouts, the weight unit the person uses, and how many proposals are waiting.',
      annotations: READ,
    },
    run(() => getOverview(authId))
  )

  server.registerTool(
    'list_plans',
    {
      title: 'List plans',
      description: 'All of the person\'s plans with name, goal, whether active, version and number of sessions.',
      annotations: READ,
    },
    run(() => listPlansForConnector(authId))
  )

  server.registerTool(
    'get_plan',
    {
      title: 'Get plan',
      description:
        'One plan in full: schedule, sessions with weekdays, and every exercise row with sets, reps, rest, notes and target weight. Includes the ids and version that propose_plan_changes needs.',
      inputSchema: { planId: z.string().min(1).max(64).describe('From get_overview or list_plans') },
      annotations: READ,
    },
    run(({ planId }: { planId: string }) => getPlanForConnector(authId, planId))
  )

  server.registerTool(
    'get_training_history',
    {
      title: 'Get training history',
      description: 'Finished workouts in a date range, newest first, with the working sets done (reps and kg), how the workout felt and how long it took. Defaults to the last 28 days.',
      inputSchema: {
        from: z.string().max(30).optional().describe('Start date, YYYY-MM-DD'),
        to: z.string().max(30).optional().describe('End date, YYYY-MM-DD'),
        limit: z.number().int().min(1).max(40).optional().describe('Most workouts to return, default 20'),
      },
      annotations: READ,
    },
    run((args: { from?: string; to?: string; limit?: number }) => getTrainingHistory(authId, args))
  )

  server.registerTool(
    'get_exercise_progress',
    {
      title: 'Get exercise progress',
      description: 'One exercise over time: every session it was trained, the best set, estimated one-rep max and how that changed.',
      inputSchema: {
        exerciseId: z.string().min(1).max(64).describe('Library exercise id, from get_plan or search_exercises'),
        days: z.number().int().min(7).max(365).optional().describe('How far back, default 180'),
      },
      annotations: READ,
    },
    run((args: { exerciseId: string; days?: number }) => getExerciseProgress(authId, args))
  )

  server.registerTool(
    'search_exercises',
    {
      title: 'Search exercises',
      description: 'Search Steady\'s exercise library by name. Returns exercise ids for adding or swapping exercises in propose_plan_changes.',
      inputSchema: {
        query: z.string().max(80).optional().describe('Part of the name, e.g. "row"'),
        limit: z.number().int().min(1).max(40).optional(),
      },
      annotations: READ,
    },
    run((args: { query?: string; limit?: number }) => searchExercisesForConnector(authId, args))
  )

  server.registerTool(
    'list_proposals',
    {
      title: 'List proposals',
      description: 'Plan changes and new plans sent from Claude, with whether each is pending, approved, rejected or expired.',
      annotations: READ,
    },
    run(() => listConnectorProposals(authId))
  )

  server.registerTool(
    'propose_plan_changes',
    {
      title: 'Propose plan changes',
      description:
        'Sends changes to an existing plan for the person to approve in the Steady app; nothing changes until they do. ' +
        'Edits use ids from get_plan and are checked against the plan before sending. ' +
        'Edit types: plan.update (name, goal), schedule.set (FIXED or ROTATION, weekStartsOn, trainingDays), session.update, ' +
        'session.move (weekday, optional weekOf YYYY-MM-DD for one week only), session.reorder, exercise.update (sets, repsMin, repsMax, restSeconds, notes, perSide, amrap, customName, warmupSets 0-4: planned warm-up sets that ramp up before the first working set), ' +
        'exercise.add, exercise.remove, exercise.reorder, exercise.swap, exercise.superset, exercise.unsuperset. ' +
        'exercise.add and exercise.swap take exerciseId from search_exercises, or exerciseName instead when the library has no match: Steady then adds it as the person\'s own custom exercise (shown as Custom, with no demo yet).',
      inputSchema: {
        planId: z.string().min(1).max(64),
        baseVersion: z.number().int().positive().describe('The plan version from get_plan'),
        reason: z.string().trim().min(1).max(300).describe('One plain sentence the person sees, e.g. "Your Thursday is busy, so legs moves to Friday."'),
        edits: z.array(connectorPlanEdit).min(1).max(50),
        requestId: z.string().min(8).max(100).optional().describe('Same value on a retry so the proposal is sent once'),
      },
      annotations: PROPOSE,
    },
    run((args: { planId: string; baseVersion: number; reason: string; edits: unknown[]; requestId?: string }) =>
      proposeChanges(authId, { ...args, edits: args.edits as NamedPlanEdit[] })
    )
  )

  server.registerTool(
    'edit_plan',
    {
      title: 'Edit a plan',
      description:
        'Saves changes to a plan right away. Only works when the person set Claude to Can edit for this plan (claudeAccess "edit"); otherwise use propose_plan_changes. ' +
        'Takes the same edits as propose_plan_changes except exercise.remove (use remove_exercises). The person sees each change in Steady and can undo it. ' +
        'Tell the person what you changed.',
      inputSchema: {
        planId: z.string().min(1).max(64),
        baseVersion: z.number().int().positive().describe('The plan version from get_plan'),
        reason: z.string().trim().min(1).max(300).describe('One plain sentence the person sees in Activity'),
        edits: z.array(connectorPlanEdit).min(1).max(50),
        requestId: z.string().min(8).max(100).optional().describe('Same value on a retry so the change is saved once'),
      },
      annotations: EDIT,
    },
    run((args: { planId: string; baseVersion: number; reason: string; edits: unknown[]; requestId?: string }) =>
      editPlanDirect(authId, { ...args, edits: args.edits as NamedPlanEdit[] })
    )
  )

  server.registerTool(
    'remove_exercises',
    {
      title: 'Remove exercises from a plan',
      description:
        'Removes exercise rows from a plan. Needs claudeAccess "edit" on the plan. Two steps: call without confirmationId to get exactly what would be removed and a confirmationId; ' +
        'show that to the person and ask; only after they clearly say yes, call again with the confirmationId. They can put the exercises back in Steady for 30 days. Logged workouts are never touched.',
      inputSchema: {
        planId: z.string().min(1).max(64),
        baseVersion: z.number().int().positive().describe('The plan version from get_plan'),
        sessionExerciseIds: z.array(z.string().min(1).max(64)).min(1).max(20).describe('Exercise row ids from get_plan'),
        reason: z.string().trim().min(1).max(300).describe('One plain sentence the person sees'),
        confirmationId: z.string().min(1).max(64).optional().describe('From the first call, only after the person said yes'),
      },
      annotations: DESTRUCTIVE,
    },
    run((args: { planId: string; baseVersion: number; sessionExerciseIds: string[]; reason: string; confirmationId?: string }) => removeExercises(authId, args))
  )

  server.registerTool(
    'delete_plan',
    {
      title: 'Delete a plan',
      description:
        'Deletes one of the person\'s plans (not the active one). Needs claudeAccess "edit" on the plan. Two steps: call without confirmationId to get what would be deleted and a confirmationId; ' +
        'show that to the person and ask; only after they clearly say yes, call again with the confirmationId. The plan moves to Recently deleted in Steady for 30 days and its workout history is kept.',
      inputSchema: {
        planId: z.string().min(1).max(64),
        confirmationId: z.string().min(1).max(64).optional().describe('From the first call, only after the person said yes'),
      },
      annotations: DESTRUCTIVE,
    },
    run((args: { planId: string; confirmationId?: string }) => deletePlan(authId, args))
  )

  server.registerTool(
    'propose_plan',
    {
      title: 'Propose a new plan',
      description:
        'Sends a complete new plan for the person to review and start in the Steady app; nothing changes until they do. ' +
        'Exercise names are matched to Steady\'s library, and any it isn\'t sure of are flagged for the person to confirm.',
      inputSchema: newPlan.shape,
      annotations: PROPOSE,
    },
    run((args: unknown) => proposeNewPlan(authId, newPlan.parse(args)))
  )

  return server
}
