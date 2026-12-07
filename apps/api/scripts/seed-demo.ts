/**
 * SQL for the read-only demo account used to try the Claude connector. Sample data only: a 4-day upper/lower plan and six
 * weeks of finished workouts with steady progress. Running it again resets the account.
 *
 *   pnpm --filter @steady/api exec tsx scripts/seed-demo.ts <supabase-user-id> <email> > demo.sql
 *
 * The Supabase user must exist first (created in the dashboard with email and password).
 */

const [authId, email] = process.argv.slice(2)
if (!authId || !/^[0-9a-f-]{36}$/.test(authId) || !email) {
  console.error('Usage: seed-demo.ts <supabase-user-id> <email>')
  process.exit(1)
}

const userId = 'demo_user'
const planId = 'demo_plan_upper_lower'
const q = (v: string | null) => (v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`)
const json = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`

interface Row { exerciseId: string; name: string; sets: number; repsMin: number; repsMax: number; rest: number; startKg: number; stepKg: number }
interface Day { id: string; name: string; weekday: number; subtitle: string; rows: Row[] }

const days: Day[] = [
  {
    id: 'demo_s_upper_a', name: 'Upper A', weekday: 0, subtitle: 'Chest, back, shoulders',
    rows: [
      { exerciseId: 'ex_barbell_bench_press', name: 'Barbell Bench Press', sets: 4, repsMin: 6, repsMax: 8, rest: 150, startKg: 70, stepKg: 2.5 },
      { exerciseId: 'ex_barbell_row', name: 'Barbell Row', sets: 4, repsMin: 8, repsMax: 10, rest: 120, startKg: 60, stepKg: 2.5 },
      { exerciseId: 'ex_overhead_press', name: 'Overhead Press', sets: 3, repsMin: 6, repsMax: 8, rest: 120, startKg: 40, stepKg: 1.25 },
      { exerciseId: 'ex_lat_pulldown', name: 'Lat Pulldown', sets: 3, repsMin: 10, repsMax: 12, rest: 90, startKg: 55, stepKg: 2.5 },
      { exerciseId: 'ex_cable_pushdown', name: 'Cable Pushdown', sets: 3, repsMin: 12, repsMax: 15, rest: 60, startKg: 25, stepKg: 1.25 },
    ],
  },
  {
    id: 'demo_s_lower_a', name: 'Lower A', weekday: 1, subtitle: 'Squat focus',
    rows: [
      { exerciseId: 'ex_barbell_back_squat', name: 'Barbell Back Squat', sets: 4, repsMin: 5, repsMax: 6, rest: 180, startKg: 90, stepKg: 2.5 },
      { exerciseId: 'ex_romanian_deadlift', name: 'Romanian Deadlift', sets: 3, repsMin: 8, repsMax: 10, rest: 120, startKg: 80, stepKg: 2.5 },
      { exerciseId: 'ex_leg_press', name: 'Leg Press', sets: 3, repsMin: 10, repsMax: 12, rest: 90, startKg: 140, stepKg: 5 },
      { exerciseId: 'ex_leg_curl', name: 'Leg Curl', sets: 3, repsMin: 10, repsMax: 12, rest: 60, startKg: 40, stepKg: 2.5 },
      { exerciseId: 'ex_standing_calf_raise', name: 'Standing Calf Raise', sets: 3, repsMin: 12, repsMax: 15, rest: 60, startKg: 60, stepKg: 2.5 },
    ],
  },
  {
    id: 'demo_s_upper_b', name: 'Upper B', weekday: 3, subtitle: 'Shoulders and arms',
    rows: [
      { exerciseId: 'ex_incline_dumbbell_press', name: 'Incline Dumbbell Press', sets: 3, repsMin: 8, repsMax: 10, rest: 120, startKg: 24, stepKg: 1 },
      { exerciseId: 'ex_pull_up', name: 'Pull-Up', sets: 3, repsMin: 6, repsMax: 10, rest: 120, startKg: 0, stepKg: 0 },
      { exerciseId: 'ex_seated_cable_row', name: 'Seated Cable Row', sets: 3, repsMin: 10, repsMax: 12, rest: 90, startKg: 55, stepKg: 2.5 },
      { exerciseId: 'ex_lateral_raise', name: 'Lateral Raise', sets: 3, repsMin: 12, repsMax: 15, rest: 60, startKg: 8, stepKg: 0.5 },
      { exerciseId: 'ex_ez_bar_curl', name: 'EZ-Bar Curl', sets: 3, repsMin: 10, repsMax: 12, rest: 60, startKg: 25, stepKg: 1.25 },
    ],
  },
  {
    id: 'demo_s_lower_b', name: 'Lower B', weekday: 4, subtitle: 'Hinge focus',
    rows: [
      { exerciseId: 'ex_deadlift', name: 'Deadlift', sets: 3, repsMin: 4, repsMax: 5, rest: 180, startKg: 120, stepKg: 5 },
      { exerciseId: 'ex_bulgarian_split_squat', name: 'Bulgarian Split Squat', sets: 3, repsMin: 8, repsMax: 10, rest: 90, startKg: 16, stepKg: 1 },
      { exerciseId: 'ex_hip_thrust', name: 'Hip Thrust', sets: 3, repsMin: 8, repsMax: 12, rest: 90, startKg: 80, stepKg: 5 },
      { exerciseId: 'ex_leg_extension', name: 'Leg Extension', sets: 3, repsMin: 12, repsMax: 15, rest: 60, startKg: 45, stepKg: 2.5 },
      { exerciseId: 'ex_plank', name: 'Plank', sets: 3, repsMin: 0, repsMax: 0, rest: 60, startKg: 0, stepKg: 0 },
    ],
  },
]

const WEEKS = 6
const now = new Date()

const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 17, 30))
monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - WEEKS * 7)

const out: string[] = ['BEGIN;']
out.push(`DELETE FROM "WorkoutLog" WHERE "userId" = ${q(userId)};`)
out.push(`DELETE FROM "PlanChangeProposal" WHERE "userId" = ${q(userId)};`)
out.push(`DELETE FROM "ImportJob" WHERE "userId" = ${q(userId)};`)
out.push(`DELETE FROM "Plan" WHERE "userId" = ${q(userId)};`)
out.push(`INSERT INTO "User" (id, "authId", email, name, "experienceLevel", "trainingLocation", "preferredDays", "displayWeightUnit", "createdAt", "updatedAt")
VALUES (${q(userId)}, ${q(authId)}, ${q(email)}, 'Demo', 'REGULARLY', 'GYM', 4, 'KG', now(), now())
ON CONFLICT ("authId") DO UPDATE SET email = EXCLUDED.email, name = 'Demo', "displayWeightUnit" = 'KG', "updatedAt" = now();`)
out.push(`INSERT INTO "Plan" (id, "userId", name, description, "weeksTotal", "daysPerWeek", source, goal, "startsOn", "scheduleMode", "weekStartsOn", "currentWeek", "currentVersion", "isActive", "createdAt", "updatedAt")
VALUES (${q(planId)}, ${q(userId)}, '4-day upper/lower', 'Sample plan for the Steady demo account', 12, 4, 'MANUAL', 'Get stronger on the big lifts', ${q(monday.toISOString())}, 'FIXED', 0, ${WEEKS + 1}, 1, true, now(), now());`)

const snapshotSessions: unknown[] = []
days.forEach((d, dayIndex) => {
  out.push(`INSERT INTO "Session" (id, "planId", name, "dayIndex", weekday, kind, subtitle, "estimatedMinutes", "focusAreas", "createdAt", "updatedAt")
VALUES (${q(d.id)}, ${q(planId)}, ${q(d.name)}, ${dayIndex}, ${d.weekday}, 'TRAINING', ${q(d.subtitle)}, 60, '{}', now(), now());`)
  const exercises: unknown[] = []
  d.rows.forEach((r, order) => {
    const id = `${d.id}_r${order + 1}`
    const amrap = r.repsMax === 0
    const target = r.startKg ? r.startKg + r.stepKg * WEEKS : null
    out.push(`INSERT INTO "SessionExercise" (id, "sessionId", "exerciseId", "order", sets, "repsMin", "repsMax", "restSeconds", "perSide", amrap, "suggestedWeightKg", "sourceText")
VALUES (${q(id)}, ${q(d.id)}, ${q(r.exerciseId)}, ${order}, ${r.sets}, ${r.repsMin}, ${r.repsMax}, ${r.rest}, ${r.exerciseId === 'ex_bulgarian_split_squat'}, ${amrap}, ${target ?? 'NULL'}, ${q(r.name)});`)
    exercises.push({ id, exerciseId: r.exerciseId, order, sets: r.sets, repsMin: r.repsMin, repsMax: r.repsMax, restSeconds: r.rest, suggestedWeightKg: target, notes: null, amrap, perSide: r.exerciseId === 'ex_bulgarian_split_squat' })
  })
  snapshotSessions.push({ id: d.id, name: d.name, dayIndex, weekday: d.weekday, kind: 'TRAINING', subtitle: d.subtitle, note: null, estimatedMinutes: 60, focusAreas: [], exercises })
})

out.push(`INSERT INTO "PlanVersion" (id, "planId", "versionNumber", snapshot, "changeReason", "changedBy", "createdAt")
VALUES ('demo_plan_v1', ${q(planId)}, 1, ${json({ name: '4-day upper/lower', description: 'Sample plan for the Steady demo account', goal: 'Get stronger on the big lifts', weeksTotal: 12, daysPerWeek: 4, currentWeek: WEEKS + 1, isActive: true, scheduleMode: 'FIXED', weekStartsOn: 0, sessions: snapshotSessions })}, 'Demo plan', 'system', now());`)

const feelings = ['RIGHT', 'RIGHT', 'EASY', 'RIGHT', 'HARD'] as const
let n = 0
for (let week = 0; week < WEEKS; week++) {
  days.forEach((d, di) => {
    if ((week === 2 && di === 3) || (week === 4 && di === 1)) return
    const start = new Date(monday)
    start.setUTCDate(monday.getUTCDate() + week * 7 + d.weekday)
    const end = new Date(start.getTime() + (52 + ((week + di) % 4) * 4) * 60_000)
    let minute = 0
    const logs = d.rows.map((r) => ({
      exerciseId: r.exerciseId,
      sets: Array.from({ length: r.sets }, (_, s) => {
        minute += 3
        const reps = r.repsMax === 0 ? 45 + week * 5 : Math.max(r.repsMin, r.repsMax - s - (week % 2))
        return { status: 'done', reps, weightKg: r.startKg + r.stepKg * week, loggedAt: new Date(start.getTime() + minute * 60_000).toISOString() }
      }),
    }))
    n++
    out.push(`INSERT INTO "WorkoutLog" (id, "userId", "planId", "sessionId", "startedAt", "completedAt", "displayWeightUnitAtStart", "exerciseLogs", feeling, "createdAt")
VALUES (${q(`demo_w${n}`)}, ${q(userId)}, ${q(planId)}, ${q(d.id)}, ${q(start.toISOString())}, ${q(end.toISOString())}, 'KG', ${json(logs)}, ${q(feelings[(week + di) % feelings.length])}, ${q(start.toISOString())});`)
  })
}
out.push('COMMIT;')
console.log(out.join('\n'))
