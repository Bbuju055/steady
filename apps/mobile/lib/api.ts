import type { FigureSpec } from '../components/figure3d/rig'
import { accessToken } from './supabase'
import { demoApi, DEMO } from './demo'
import type { PlanEdit } from './plan-edits'
import type { ScheduleMode, WeekChange, WeekMove, WeekSkip, Weekday } from './schedule'
import { testOffline } from './test-offline'

/** The phone's IANA time zone now. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export type { PlanEdit, ScheduleMode, WeekChange, WeekMove, WeekSkip, Weekday }

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1').replace(/\/$/, '')
/** The API's own site (privacy policy, connector page): the API URL without /api/v1. */
export const SITE_URL = API_URL.replace(/\/api\/v1$/, '')

export type MovementPattern =
  | 'squat' | 'hinge' | 'lunge' | 'push_h' | 'push_v' | 'pull_h' | 'pull_v'
  | 'core' | 'arms' | 'calves' | 'carry' | 'isolation'

export interface Exercise {
  id: string
  slug: string
  name: string
  movementPattern: MovementPattern | null
  muscleGroups: string[]
  equipment: string[]
  rationale: string
  focusCues: string[]
  demoUrl?: string | null
  /** Other names people write for it, for search. Older servers don't send them. */
  aliases?: string[]

  createdByUserId?: string | null
}

/** The person's own exercise, not one from Steady's library. */
export const isCustom = (e: Pick<Exercise, 'createdByUserId'>) => !!e.createdByUserId

export interface SessionExercise {
  id: string
  exerciseId: string
  order: number

  customName: string | null
  sets: number
  repsMin: number
  repsMax: number
  restSeconds: number

  warmupSets?: number
  perSide: boolean
  amrap: boolean
  section: string | null
  notes: string | null
  supersetGroup: string | null
  suggestedWeightKg: number | null
  exercise: Exercise
  alternativeExercise?: Exercise | null
}

export interface SessionOptions {
  supersets?: string[][]
  swaps?: { from: string; to: string; when: string | null }[]
}

export interface Session {
  id: string
  planId: string
  name: string
  dayIndex: number
  weekday: Weekday | null
  kind: 'TRAINING' | 'REST'
  subtitle: string | null
  note: string | null
  estimatedMinutes: number
  focusAreas: string[]
  options: SessionOptions | null
  exercises: SessionExercise[]
}

export interface Guidance {
  warmup: string[]
  dailyTargets: { label: string; value: string | null }[]
  supplements: { name: string; dose: string | null; note: string | null }[]
  restDayNote: string | null
  checkIn: { everyWeeks: string | null; metrics: string[]; rules: string[] } | null
  notes: { title: string; text: string }[]
}

export interface Plan {
  id: string
  name: string
  description: string | null
  goal: string | null
  source: 'TEMPLATE' | 'IMPORT' | 'MANUAL'
  weeksTotal: number
  daysPerWeek: number
  currentWeek: number
  currentVersion: number
  scheduleMode: ScheduleMode
  weekStartsOn: Weekday

  weekMoves: WeekChange[] | null
  startsOn: string | null
  /** When this plan became the active one. Days before it are never shown as missed. */
  activatedAt?: string | null

  weekAnchor?: unknown
  guidance: Guidance | null
  progressionRules: { kind: string; incrementLbCompound: number | null; incrementLbIsolation: number | null; stallWeeks: number | null; rules: string[] } | null
  milestones: { weekStart: number; weekEnd: number; text: string }[] | null
  sessions: Session[]
}

export interface PlanVersionSummary {
  id: string
  versionNumber: number
  changeReason: string | null
  changedBy: string | null
  createdAt: string
}

export interface PlanListItem {
  id: string
  name: string
  isActive: boolean
  source: Plan['source']
  updatedAt: string
  /** workoutLogs is 0 for a plan saved for later and never trained. */
  _count: { sessions: number; workoutLogs?: number }
}

export interface LoggedSet {
  status: 'done' | 'skipped' | 'adjusted'
  reps?: number
  weightKg?: number
  rir?: number
}

export interface WorkoutSummary {
  id: string
  sessionId: string
  sessionName: string
  startedAt: string
  completedAt: string

  timeZone?: string | null
  feeling: 'EASY' | 'RIGHT' | 'HARD' | null
  sets: number
  volumeKg: number
  minutes: number
}

export interface ProgressSummary {
  totals: { workouts: number; sets: number; volumeKg: number }
  workouts: WorkoutSummary[]
}

export interface WorkoutDetail {
  id: string
  sessionName: string
  startedAt: string
  completedAt: string | null
  timeZone?: string | null
  feeling: 'EASY' | 'RIGHT' | 'HARD' | null
  minutes: number | null
  exercises: {
    exerciseId: string

    slot?: string
    name: string
    sets: ({ status: string; reps: number; weightKg: number; rir?: number } | null)[]
    extraSets: { kind: string; reps: number; weightKg: number }[]
  }[]
}

export interface SharedPlan {
  name: string
  goal: string | null
  weeksTotal: number
  daysPerWeek: number
  scheduleMode: 'FIXED' | 'ROTATION'
  sessions: {
    name: string
    kind: 'TRAINING' | 'REST'
    weekday: number | null
    subtitle: string | null
    estimatedMinutes: number | null
    exercises: { name: string; sets: number; repsMin: number; repsMax: number; perSide: boolean; amrap: boolean; restSeconds: number; section: string | null; supersetGroup: string | null }[]
  }[]
}

export interface CheckIn {
  id: string
  date: string
  bodyWeightKg: number | null
  note: string | null
  photoPaths: string[]
  createdAt: string
}

export interface HistoryEntry {
  workoutId: string
  date: string
  sets: { weightKg: number; reps: number }[]
}

export interface WorkoutLog {
  id: string
  sessionId: string
  planId: string
  startedAt: string
  completedAt: string | null

  timeZone?: string | null
  exerciseLogs: { exerciseId: string; sets: LoggedSet[]; extraSets?: { kind: 'warmup' | 'drop'; reps: number; weightKg: number }[] }[]
  feeling?: 'EASY' | 'RIGHT' | 'HARD' | null
  session?: { id: string; name: string } | null
}

export interface Me {
  id: string
  email: string
  name: string | null
  displayWeightUnit: 'LBS' | 'KG'
  plans: { id: string; name: string; isActive: boolean }[]

  isLibraryReviewer?: boolean

  watched?: WatchedLift[]
}

export interface WatchedLift {
  exerciseId: string
  name: string
}

/** How many lifts can be watched at once (the server's limit). */
export const MAX_WATCHED = 3

/** An exercise Claude added, waiting to join the library. */
export interface LibraryCandidate {
  id: string
  name: string
  slug: string
  requests: number
  status: 'WAITING' | 'DRAFTING' | 'DRAFTED' | 'FAILED' | 'APPROVED' | 'REJECTED'
  draft: {
    movementPattern: string | null
    muscleGroups: string[]
    equipment: string[]
    difficulty: string
    rationale: string
    focusCues: string[]
    spec: FigureSpec | null
    note?: string
  } | null
  problems: string[] | null
  error: string | null
}

export interface ToolContext {
  activePlan: Plan | null
  nextSession: Session | null
  recentWorkouts: WorkoutLog[]
  activeWorkout: (WorkoutLog & { session: Session }) | null
}

export interface ParsedExercise {
  name: string
  section: string | null
  sets: number
  repsMin: number | null
  repsMax: number | null
  perSide: boolean
  amrap: boolean
  restSeconds: number | null
  notes: string | null
  alternatives: string[]
  equipmentOptions: string[]
  sourceText: string | null
}

export interface ParsedSession {
  name: string
  dayNumber: number | null
  weekday: Weekday | null
  subtitle: string | null
  estimatedMinutes: number | null
  note: string | null
  exercises: ParsedExercise[]
  supersets: string[][]
  swaps: { from: string; to: string; when: string | null }[]
}

export interface ParsedProgram {
  name: string
  goal: string | null
  restWeekdays: Weekday[]
  sessions: ParsedSession[]
  progression: Plan['progressionRules']
  milestones: { weekStart: number; weekEnd: number; text: string }[]
  guidance: Guidance
}

export interface MatchCandidate { exerciseId: string; name: string; score: number }
export interface ExerciseMatch {
  status: 'matched' | 'suggested' | 'unmatched'
  exerciseId: string | null
  confidence: number
  candidates: MatchCandidate[]
}
export interface RowMatch extends ExerciseMatch {
  rowId: string
  writtenName: string
  alternative: (ExerciseMatch & { writtenName: string }) | null
}

export interface ImportView {
  id: string
  status: 'PARSING' | 'NEEDS_REVIEW' | 'APPROVED' | 'FAILED'
  fileName: string | null
  parser: string | null
  createdAt: string
  planId: string | null
  error: string | null
  draft: { program: ParsedProgram; matches: RowMatch[] } | null
  summary: { sessions: number; exercises: number; matched: number; suggested: number; unmatched: number; restDays: number } | null
  warnings: { path: string; message: string }[]
  blockingIssues: string[]
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public details?: Record<string, unknown>) {
    super(message)
  }
}

/** Another workout is still open with sets in it (409 WORKOUT_IN_PROGRESS), and which one. */
export interface OpenWorkout {
  workoutId: string
  sessionId: string
  sessionName: string
  startedAt: string
  sets: number
}

export function openWorkoutOf(e: unknown): OpenWorkout | null {
  if (!(e instanceof ApiError) || e.code !== 'WORKOUT_IN_PROGRESS' || !e.details) return null
  const d = e.details
  return typeof d.workoutId === 'string' && typeof d.sessionId === 'string'
    ? { workoutId: d.workoutId, sessionId: d.sessionId, sessionName: typeof d.sessionName === 'string' ? d.sessionName : 'A workout', startedAt: typeof d.startedAt === 'string' ? d.startedAt : '', sets: typeof d.sets === 'number' ? d.sets : 0 }
    : null
}

export interface ProStatus {
  pro: boolean
  source: 'comp' | 'revenuecat' | null
  expiresAt: string | null
  productId: string | null
  inTrial: boolean
  willRenew: boolean
  /** The free first plan import is still there (only matters without Pro). */
  freeImportAvailable: boolean

  importsThisMonth: number
}

/** The server said this needs Steady Pro (HTTP 402). */
export const needsPro = (e: unknown) => e instanceof ApiError && (e.status === 402 || e.code === 'PRO_REQUIRED')

export interface ClaudePlanChange {
  id: string
  planId: string
  planName: string
  summary: string
  reason: string

  lines: string[]
  /** The plan changed since Claude sent this, so it can't be applied any more. */
  outdated: boolean
  createdAt: string
  expiresAt: string
}

export interface ClaudeNewPlan {
  importId: string
  name: string
  summary: { sessions: number; exercises: number; needsConfirmation: number; unmatched: number } | null
  createdAt: string
}

export interface ConnectorState {
  links: { client: string; connected: boolean; connectedAt: string; lastUsedAt: string | null }[]
  inbox: { planChanges: ClaudePlanChange[]; newPlans: ClaudeNewPlan[] }
}

/** What Claude may do: read only, suggest changes you approve, or edit directly (undoable). */
export type ClaudeAccess = 'read' | 'suggest' | 'edit'

export type CalendarProvider = 'google' | 'microsoft'

export interface CalendarConnection {
  provider: CalendarProvider
  accountEmail: string | null
  connectedAt: string
  lastCheckedAt: string | null

  needsReconnect: boolean
}

export interface CalendarsState {
  available: CalendarProvider[]
  connections: CalendarConnection[]
}

export interface ClaudeSettings {
  access: ClaudeAccess

  plans: { id: string; name: string; isActive: boolean; access: ClaudeAccess | null; createdAt: string }[]
  activityCount: number
  deletedCount: number
}

export interface ClaudeActivity {
  id: string
  kind: 'plan.edit' | 'exercise.remove' | 'plan.delete'
  planId: string
  planName: string
  summary: string
  lines: string[]
  createdAt: string
  undone: boolean
  canUndo: boolean
  /** Why Undo isn't offered, e.g. "Plan changed since". */
  why: string | null
}

export interface ClaudeDeletedItem {
  activityId: string | null
  kind: 'plan' | 'exercises'
  title: string
  detail: string
  deletedAt: string
  daysLeft: number
  canRestore: boolean
  why: string | null
}

const TIMEOUT_MS = 20_000
const SLOW_TIMEOUT_MS = 90_000

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (testOffline()) throw new ApiError("Can't reach Steady right now. Check your connection.", 0, 'OFFLINE')
  const token = await accessToken()
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)

  headers.set('X-Timezone', deviceTimeZone())
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')

  // Without a limit a request on a dead connection can hang for minutes, leaving a spinner that
  // never ends. Imports and library drafts wait on Claude, so they get longer.
  const slow = init.body instanceof FormData || /^\/(imports|library)\b|^\/users\/me\/export/.test(path)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), slow ? SLOW_TIMEOUT_MS : TIMEOUT_MS)
  let res: Response
  let body: { error?: string | { message?: string; code?: string; details?: Record<string, unknown> } } | null
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers, signal: controller.signal })
    body = await res.json().catch((e: unknown) => {
      if (controller.signal.aborted) throw e
      return null
    })
  } catch {
    throw new ApiError("Can't reach Steady right now. Check your connection.", 0, 'OFFLINE')
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    const err = body?.error
    const message = typeof err === 'string' ? err : err?.message ?? 'Something went wrong.'
    throw new ApiError(message, res.status, typeof err === 'object' ? err?.code : undefined, typeof err === 'object' ? err?.details : undefined)
  }
  return body as T
}

const json = (body: unknown) => JSON.stringify(body)

export function newIdempotencyKey() {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const live = {
  me: () => request<Me>('/users/me'),
  updateMe: (patch: { name?: string; displayWeightUnit?: 'LBS' | 'KG' }) => request<Me>('/users/me', { method: 'PATCH', body: json(patch) }),
  registerPushDevice: (device: { token: string; timeZone: string; platform: 'ios' | 'android' }) =>
    request<{ registered: boolean }>('/users/me/push-device', { method: 'PUT', body: json(device) }),
  removePushDevice: (token: string) => request<{ removed: boolean }>('/users/me/push-device', { method: 'DELETE', body: json({ token }) }),

  scheduleRestEnd: (input: { token: string; endsInMs: number; startedAt: number; endsAt: number; next: string }) =>
    request<{ scheduled: boolean }>('/users/me/rest-activity', { method: 'PUT', body: json(input) }),
  cancelRestEnd: () => request<{ cancelled: boolean }>('/users/me/rest-activity', { method: 'DELETE' }),

  setWatched: (exerciseIds: string[]) => request<{ watched: WatchedLift[] }>('/users/me/watched-lifts', { method: 'PUT', body: json({ exerciseIds }) }),
  context: () => request<ToolContext>('/tools/context'),
  pro: () => request<ProStatus>('/users/me/pro'),

  refreshPro: () => request<ProStatus>('/users/me/pro/refresh', { method: 'POST' }),
  plan: (id: string) => request<Plan>(`/plans/${id}`),
  session: (id: string) => request<Session>(`/sessions/${id}`),

  createImportFromFile: (file: { uri: string; name: string; mimeType?: string | null; webFile?: File }) => {
    const form = new FormData()
    if (file.webFile) form.append('file', file.webFile, file.name)

    else form.append('file', { uri: file.uri, name: file.name, type: file.mimeType ?? 'application/octet-stream' } as unknown as Blob)
    return request<ImportView>('/imports', { method: 'POST', body: form })
  },

  createImportFromPhotos: (photos: { uri: string }[]) => {
    const form = new FormData()
    photos.forEach((p, i) => form.append('photos', { uri: p.uri, name: `page-${i + 1}.jpg`, type: 'image/jpeg' } as unknown as Blob))
    return request<ImportView>('/imports', { method: 'POST', body: form })
  },
  createImportFromText: (text: string) => request<ImportView>('/imports', { method: 'POST', body: json({ text }) }),
  /** The built-in sample plan, ready for review. For anyone without a file to hand. */
  createSampleImport: () => request<ImportView>('/imports/sample', { method: 'POST' }),
  getImport: (id: string) => request<ImportView>(`/imports/${id}`),
  listImports: () => request<ImportView[]>('/imports'),
  updateImport: (id: string, patch: { matches?: Record<string, { exerciseId: string | null; alternativeExerciseId?: string | null }>; program?: ParsedProgram }) =>
    request<ImportView>(`/imports/${id}`, { method: 'PATCH', body: json(patch) }),
  /** `activate: false` saves the plan to the person's plans without making it current. */
  approveImport: (id: string, opts: { startsOn?: string; activate?: boolean } = {}) =>
    request<{ planId: string; alreadyApproved: boolean }>(`/imports/${id}/approve`, { method: 'POST', body: json(opts) }),
  dismissImport: (id: string) => request<{ status: string }>(`/imports/${id}/dismiss`, { method: 'POST' }),
  restoreImport: (id: string) => request<{ status: string }>(`/imports/${id}/restore`, { method: 'POST' }),
  searchExercises: (q: string) => request<Exercise[]>(`/exercises?q=${encodeURIComponent(q)}&limit=20`),
  libraryExercises: () => request<Exercise[]>('/exercises?limit=500'),
  updateExercise: (id: string, patch: { name?: string; rationale?: string; focusCues?: string[] }) =>
    request<Exercise>(`/exercises/${id}`, { method: 'PATCH', body: json(patch) }),

  /**
   * `startedAt` keeps the real start time when a lost workout is saved again, and `timeZone`
   * the zone it began in, so it counts on the day the clock showed there.
   */
  startWorkout: (sessionId: string, key: string, startedAt?: string, timeZone: string = deviceTimeZone()) =>
    request<{ workoutId: string; resumed?: boolean }>('/tools/workouts/start', { method: 'POST', body: json({ sessionId, idempotencyKey: key, startedAt, timeZone, actor: 'user', channel: 'app' }) }),
  logSet: (workoutId: string, input: { exerciseId: string; slot?: string; setNumber: number; status: LoggedSet['status']; reps?: number; weight?: number; unit?: 'LBS' | 'KG'; rir?: number; loggedAt?: string; idempotencyKey: string }) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/log-set`, { method: 'PATCH', body: json({ ...input, actor: 'user', channel: 'app' }) }),

  editPlan: (planId: string, baseVersion: number, edits: PlanEdit[]) =>
    request<Plan>(`/plans/${planId}`, { method: 'PATCH', body: json({ baseVersion, edits, idempotencyKey: newIdempotencyKey() }) }),

  history: (exerciseIds: string[], days = 180) =>
    request<Record<string, HistoryEntry[]>>(`/users/me/history?exerciseIds=${encodeURIComponent(exerciseIds.join(','))}&days=${days}`),

  progress: (days = 56) => request<ProgressSummary>(`/users/me/progress?days=${days}`),
  workoutDetail: (id: string) => request<WorkoutDetail>(`/users/me/workouts/${id}`),
  checkIns: () => request<CheckIn[]>('/users/me/check-ins'),
  createCheckIn: (input: { date: string; bodyWeightKg?: number | null; note?: string | null; photoPaths: string[] }) =>
    request<CheckIn>('/users/me/check-ins', { method: 'POST', body: json(input) }),
  deleteCheckIn: (id: string) => request<{ deleted: boolean; photoPaths: string[] }>(`/users/me/check-ins/${id}`, { method: 'DELETE' }),
  exportAccount: () => request<unknown>('/users/me/export'),
  /** appleAuthorizationCode: a fresh Sign in with Apple code, so the server can unlink the Apple ID. */
  deleteAccount: (appleAuthorizationCode?: string | null) =>
    request<{ deleted: boolean; apple?: string }>('/users/me', { method: 'DELETE', body: json({ confirm: 'DELETE', appleAuthorizationCode: appleAuthorizationCode ?? null }) }),
  listPlans: () => request<PlanListItem[]>('/plans'),
  createPlan: (name: string, days: number) => request<{ planId: string }>('/plans', { method: 'POST', body: json({ name, days }) }),
  duplicatePlan: (planId: string, name?: string) => request<{ planId: string }>(`/plans/${planId}/duplicate`, { method: 'POST', body: json(name ? { name } : {}) }),
  activatePlan: (planId: string) => request<{ planId: string }>(`/plans/${planId}/activate`, { method: 'POST' }),
  /** Next-time weights accepted on the progression card; they don't add a plan version. */
  setTargets: (planId: string, targets: { sessionExerciseId: string; weightKg: number | null }[]) =>
    request<{ updated: number }>(`/plans/${planId}/targets`, { method: 'PUT', body: json({ targets }) }),
  /** A read-only link to the plan as it is now. */
  sharePlan: (planId: string) => request<{ token: string; url: string }>(`/plans/${planId}/share`, { method: 'POST' }),
  stopSharing: (planId: string) => request<{ revoked: number }>(`/plans/${planId}/share`, { method: 'DELETE' }),
  sharedPlan: (token: string) => request<SharedPlan>(`/shares/${encodeURIComponent(token)}`),
  copySharedPlan: (token: string) => request<{ planId: string; skipped: number }>(`/shares/${encodeURIComponent(token)}/copy`, { method: 'POST' }),
  planVersions: (planId: string) => request<PlanVersionSummary[]>(`/plans/${planId}/versions`),
  rollbackPlan: (planId: string, toVersion: number) =>
    request<{ currentVersion: number }>(`/plans/${planId}/rollback`, { method: 'POST', body: json({ toVersion, idempotencyKey: newIdempotencyKey() }) }),

  correctSet: (workoutId: string, input: { exerciseId: string; slot?: string; setNumber: number; status: LoggedSet['status']; reps?: number; weight?: number; unit?: 'LBS' | 'KG'; idempotencyKey: string }) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/correct-set`, { method: 'PATCH', body: json({ ...input, actor: 'user', channel: 'app' }) }),
  removeSet: (workoutId: string, input: { exerciseId: string; slot?: string; setNumber: number; idempotencyKey: string }) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/remove-set`, { method: 'POST', body: json({ ...input, actor: 'user', channel: 'app' }) }),
  logExtraSet: (workoutId: string, input: { exerciseId: string; slot?: string; kind: 'warmup' | 'drop'; reps: number; weight?: number; unit?: 'LBS' | 'KG'; loggedAt?: string; idempotencyKey: string }) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/extra-set`, { method: 'POST', body: json({ ...input, actor: 'user', channel: 'app' }) }),
  removeExtraSet: (workoutId: string, input: { exerciseId: string; slot?: string; idempotencyKey: string }) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/remove-extra-set`, { method: 'POST', body: json({ ...input, actor: 'user', channel: 'app' }) }),
  discardWorkout: (workoutId: string, key: string) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/discard`, { method: 'POST', body: json({ idempotencyKey: key, actor: 'user', channel: 'app' }) }),

  deleteWorkout: (workoutId: string, key: string) =>
    request<{ success: boolean }>(`/tools/workouts/${workoutId}/discard`, { method: 'POST', body: json({ idempotencyKey: key, finished: true, actor: 'user', channel: 'app' }) }),

  connector: () => request<ConnectorState>('/connector'),
  approveProposal: (planId: string, proposalId: string) =>
    request<unknown>(`/plans/${planId}/proposals/${proposalId}/approve`, { method: 'POST', body: json({ idempotencyKey: newIdempotencyKey(), approvedBy: 'user', approvalSource: 'app' }) }),
  rejectProposal: (planId: string, proposalId: string) =>
    request<unknown>(`/plans/${planId}/proposals/${proposalId}/reject`, { method: 'POST', body: json({ idempotencyKey: newIdempotencyKey(), rejectedBy: 'user', rejectionSource: 'app' }) }),
  disconnectClaude: () => request<{ connected: boolean }>('/connector/claude/disconnect', { method: 'POST' }),
  claudeSettings: () => request<ClaudeSettings>('/connector/claude/settings'),
  setClaudeAccess: (access: ClaudeAccess) => request<{ access: ClaudeAccess }>('/connector/claude/access', { method: 'PUT', body: json({ access }) }),
  setPlanClaudeAccess: (planId: string, access: ClaudeAccess | null) =>
    request<{ planId: string; access: ClaudeAccess | null }>(`/connector/claude/plans/${planId}/access`, { method: 'PUT', body: json({ access }) }),
  claudeActivity: () => request<ClaudeActivity[]>('/connector/claude/activity'),
  undoClaudeActivity: (id: string) => request<{ undone: boolean; planId: string }>(`/connector/claude/activity/${id}/undo`, { method: 'POST' }),
  claudeDeleted: () => request<ClaudeDeletedItem[]>('/connector/claude/deleted'),

  calendars: () => request<CalendarsState>('/calendars'),

  connectCalendar: (provider: CalendarProvider) => request<{ url: string; returnUrl: string }>(`/calendars/${provider}/connect`, { method: 'POST' }),
  disconnectCalendar: (provider: CalendarProvider) => request<{ disconnected: boolean; revoked: boolean }>(`/calendars/${provider}`, { method: 'DELETE' }),
  /** Busy start and end times from connected calendars. Never stored on the server. */
  calendarBusy: (from: string, to: string) =>
    request<{ spans: { start: string; end: string }[]; sources: { provider: CalendarProvider; ok: boolean }[] }>(`/calendars/busy?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

  libraryFigures: () => request<{ version: number; specs: Record<string, FigureSpec> }>('/library/figures'),
  libraryCandidates: () => request<LibraryCandidate[]>('/library/candidates'),
  reviewCandidate: (id: string, action: 'approve' | 'reject' | 'redraft') => request<unknown>(`/library/candidates/${id}/${action}`, { method: 'POST' }),
  /** endedAt: when the workout really ended, for a workout saved later because it finished with no signal. */
  completeWorkout: (workoutId: string, feeling: 'EASY' | 'RIGHT' | 'HARD' | undefined, key: string, endedAt?: string) =>
    request<unknown>(`/tools/workouts/${workoutId}/complete`, { method: 'POST', body: json({ feeling, idempotencyKey: key, actor: 'user', channel: 'app', ...(endedAt ? { endedAt } : {}) }) }),
}

export type Api = typeof live

/** Demo mode (EXPO_PUBLIC_DEMO=1) runs the whole app on the bundled v2 plan, no backend. */
export const api: Api = DEMO ? demoApi : live
