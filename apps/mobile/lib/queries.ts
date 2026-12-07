import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api, ApiError, MAX_WATCHED, type Exercise, type Me, type Plan, type PlanEdit, type SessionExercise, type ToolContext, type WatchedLift } from './api'
import { demoExercises, DEMO } from './demo'
import { photoUrls } from './check-ins'
import { bodyWeightTrend, latestBodyWeight, useHealth } from './health'
import { applyPlanEdits } from './plan-edits'
import { nextSession } from './schedule'

export const keys = {
  context: ['context'] as const,
  me: ['me'] as const,
  plan: (id: string) => ['plan', id] as const,
  session: (id: string) => ['session', id] as const,
  import: (id: string) => ['import', id] as const,
}

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: api.me })
}

const NO_WATCHED: WatchedLift[] = []

/** The lifts Steady watches for this person, in the order added. */
export function useWatched(): WatchedLift[] {
  return useMe().data?.watched ?? NO_WATCHED
}

/**
 * Watch or stop watching one lift. Shows at once, then saves; a refusal (four lifts, say) puts the
 * list back and the error is on the mutation.
 */
export function useWatchLift() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ lift, watch }: { lift: WatchedLift; watch: boolean }) => {
      const now = qc.getQueryData<Me>(keys.me)?.watched ?? []
      const next = watch ? (now.some((w) => w.exerciseId === lift.exerciseId) ? now : [...now, lift]) : now.filter((w) => w.exerciseId !== lift.exerciseId)
      if (next.length > MAX_WATCHED) throw new Error(`You can watch ${MAX_WATCHED} lifts at a time. Stop watching one first.`)
      return api.setWatched(next.map((w) => w.exerciseId))
    },
    onMutate: async ({ lift, watch }) => {
      await qc.cancelQueries({ queryKey: keys.me })
      const before = qc.getQueryData<Me>(keys.me)
      if (before) {
        const now = before.watched ?? []
        const next = watch ? (now.some((w) => w.exerciseId === lift.exerciseId) ? now : [...now, lift]) : now.filter((w) => w.exerciseId !== lift.exerciseId)
        if (next.length <= MAX_WATCHED) qc.setQueryData<Me>(keys.me, { ...before, watched: next })
      }
      return { before }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(keys.me, ctx.before)
    },
    onSuccess: (res) => {
      const me = qc.getQueryData<Me>(keys.me)
      if (me) qc.setQueryData<Me>(keys.me, { ...me, watched: res.watched })
    },
  })
}

/** "What's next" is worked out on the phone, on its own clock, so it's never a day off. */
function withLocalNext(ctx: ToolContext): ToolContext {
  return ctx.activePlan ? { ...ctx, nextSession: nextSession(ctx.activePlan, ctx.recentWorkouts) } : ctx
}

export function useToolContext() {
  return useQuery({ queryKey: keys.context, queryFn: api.context, select: withLocalNext })
}

/** A session from the active plan when it's loaded (so edits show at once), else fetched on its own. */
export function useSession(id: string | undefined) {
  const context = useToolContext()
  const fromPlan = context.data?.activePlan?.sessions.find((s) => s.id === id)
  const fetched = useQuery({ queryKey: keys.session(id ?? ''), queryFn: () => api.session(id!), enabled: !!id && !fromPlan && !context.isLoading })
  return fromPlan ? { data: fromPlan, isLoading: false, error: null, refetch: fetched.refetch } : fetched
}

function showPlan(qc: QueryClient, plan: Plan) {
  qc.setQueryData<ToolContext>(keys.context, (ctx) => {
    if (!ctx) return ctx
    const next = nextSession(plan, ctx.recentWorkouts)
    return { ...ctx, activePlan: plan, nextSession: next }
  })
  for (const s of plan.sessions) qc.setQueryData(keys.session(s.id), s)
}

let queue: Promise<unknown> = Promise.resolve()

// Versions to return to, newest last: each edit made in this app session pushes the version it
// started from, and undo pops one. Undoing twice walks back two edits instead of redoing.
const undoStack: { planId: string; version: number }[] = []
const undoListeners = new Set<() => void>()
const notifyUndo = () => undoListeners.forEach((l) => l())

/** How many edits can be undone in this app session. */
export function useUndoDepth(planId: string | undefined) {
  const [depth, setDepth] = useState(0)
  useEffect(() => {
    const l = () => setDepth(undoStack.filter((u) => u.planId === planId).length)
    l()
    undoListeners.add(l)
    return () => {
      undoListeners.delete(l)
    }
  }, [planId])
  return depth
}

/**
 * Edit the active plan. The change shows immediately (same rules as the server, from
 * plan-edits.ts); if the server refuses it, the plan snaps back and the error is returned.
 */
export function usePlanEdit() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (edits: PlanEdit[]) => {
      const run = queue.then(async () => {
        let plan = qc.getQueryData<ToolContext>(keys.context)?.activePlan
        if (!plan) throw new ApiError('No plan to edit.', 0)
        let saved
        try {
          saved = await api.editPlan(plan.id, plan.currentVersion, edits)
        } catch (e) {
          // Changed somewhere else first (Claude, another phone): make the same change on the
          // newer plan when it still fits and touches nothing that moved; otherwise say so.
          if ((e as ApiError).code !== 'STALE_PLAN_VERSION') throw e
          const fresh = (await api.context()).activePlan
          const weekTouched = edits.some((x) => x.type === 'week.arrange') && JSON.stringify(fresh?.weekMoves ?? []) !== JSON.stringify(plan.weekMoves ?? [])
          if (!fresh || fresh.id !== plan.id || weekTouched || !applyPlanEdits(fresh, edits, previewContext(fresh)).ok) {
            throw new ApiError('Your plan just changed somewhere else, maybe by Claude. Take a look at it and try again.', 409, 'STALE_PLAN_VERSION')
          }
          plan = fresh
          saved = await api.editPlan(plan.id, plan.currentVersion, edits)
        }
        undoStack.push({ planId: plan.id, version: plan.currentVersion })
        notifyUndo()
        showPlan(qc, saved)
        return saved
      })
      queue = run.catch(() => undefined)
      return run
    },
    onMutate: async (edits) => {
      await qc.cancelQueries({ queryKey: keys.context })
      const before = qc.getQueryData<ToolContext>(keys.context)
      const plan = before?.activePlan
      if (!plan) return { before }
      const preview = applyPlanEdits(plan, edits, previewContext(plan))
      if (!preview.ok) throw new ApiError(preview.error, 400, 'VALIDATION_FAILED')
      showPlan(qc, preview.plan)
      return { before }
    },
    onError: (_err, _edits, ctx) => {
      if (ctx?.before) qc.setQueryData(keys.context, ctx.before)
      void qc.invalidateQueries({ queryKey: keys.context })
    },
  })
}

/** Undo the last edit made in this app session: restore the version it started from, as a new version. */
export function useUndoPlanEdit() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await queue
      const plan = qc.getQueryData<ToolContext>(keys.context)?.activePlan
      const i = plan ? undoStack.map((u) => u.planId).lastIndexOf(plan.id) : -1
      if (!plan || i < 0) throw new ApiError('Nothing to undo.', 0)
      await api.rollbackPlan(plan.id, undoStack[i].version)
      undoStack.splice(i, 1)
      notifyUndo()
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.context }),
  })
}

/** Past sets for these exercises, oldest first. */
export function useExerciseHistory(exerciseIds: string[], enabled = true) {
  const ids = [...new Set(exerciseIds)].sort()
  return useQuery({ queryKey: ['history', ids.join(',')], queryFn: () => api.history(ids), enabled: enabled && ids.length > 0, staleTime: 60_000 })
}

/** Latest body weight from Apple Health, when connected. */
export function useBodyWeight(kg: boolean) {
  const connected = useHealth((h) => h.connected)
  return useQuery({ queryKey: ['body-weight', kg, connected], queryFn: () => latestBodyWeight(kg), enabled: connected, staleTime: 5 * 60_000 })
}

/** Body weight readings for the last 4 weeks from Apple Health, when connected. */
export function useBodyWeightTrend(kg: boolean) {
  const connected = useHealth((h) => h.connected)
  return useQuery({ queryKey: ['body-weight-trend', kg, connected], queryFn: () => bodyWeightTrend(kg), enabled: connected, staleTime: 5 * 60_000 })
}

/** Connected apps and the "From Claude" inbox. The card refetches it when the app comes back to the front. */
export function useConnector() {
  return useQuery({ queryKey: ['connector'], queryFn: api.connector, staleTime: 30_000, enabled: !DEMO })
}

/** Approve or reject something Claude sent. An approval changes the plan, so plan data refreshes. */
export function useConnectorDecision() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ planId, proposalId, approve }: { planId: string; proposalId: string; approve: boolean }) =>
      approve ? api.approveProposal(planId, proposalId) : api.rejectProposal(planId, proposalId),
    onSettled: (_data, _error, vars) => {
      void qc.invalidateQueries({ queryKey: ['connector'] })
      if (vars.approve) {
        void qc.invalidateQueries({ queryKey: keys.context })
        void qc.invalidateQueries({ queryKey: keys.plan(vars.planId) })
        void qc.invalidateQueries({ queryKey: ['versions'] })
      }
    },
  })
}

export function useProgress() {
  return useQuery({ queryKey: ['progress'], queryFn: () => api.progress(56) })
}

export function useWorkoutDetail(id: string | undefined) {
  return useQuery({ queryKey: ['workout', id], queryFn: () => api.workoutDetail(id!), enabled: !!id })
}

export function useCheckIns() {
  return useQuery({ queryKey: ['check-ins'], queryFn: api.checkIns })
}

/** Signed links for check-in photos, refreshed before they expire. */
export function usePhotoUrls(paths: string[]) {
  const key = [...paths].sort().join(',')
  return useQuery({ queryKey: ['photo-urls', key], queryFn: () => photoUrls(paths), enabled: paths.length > 0, staleTime: 45 * 60_000 })
}

// Library exercises the person has seen in search, so an added exercise can show before the server answers.
const seen = new Map<string, Exercise>()

export function useExerciseSearch(q: string) {
  return useQuery({
    queryKey: ['exercises', q.trim().toLowerCase()],
    queryFn: async () => {
      const found = await api.searchExercises(q)
      for (const e of found) seen.set(e.id, e)
      return found
    },
    staleTime: 5 * 60_000,
  })
}

/** Every exercise the person can use (Steady's and their own), searched on the phone. */
export function useLibrary() {
  return useQuery({
    queryKey: ['library'],
    queryFn: async () => {
      const all = await api.libraryExercises()
      for (const e of all) seen.set(e.id, e)
      return all
    },
    staleTime: 10 * 60_000,
  })
}

let previewIds = 0
function previewContext(plan: Plan) {
  const library = new Map(seen)
  for (const s of plan.sessions) for (const e of s.exercises) library.set(e.exerciseId, e.exercise)
  if (DEMO) for (const e of demoExercises()) library.set(e.id, e)
  return {
    makeId: () => `pending-${++previewIds}`,
    exerciseFields: (exerciseId: string): Partial<SessionExercise> | null => {
      const exercise = library.get(exerciseId)
      return exercise ? { exercise, alternativeExercise: null, section: null, supersetGroup: null, suggestedWeightKg: null } : null
    },
  }
}
