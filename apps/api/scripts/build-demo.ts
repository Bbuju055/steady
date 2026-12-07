// Builds the mobile app's demo data (EXPO_PUBLIC_DEMO=1) from the five-day sample program,
// using the same extract, parse and match code as the API.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { extractPlanText } from '../src/services/import/extract'
import { parsePlanTextWithRules } from '../src/services/import/parse-rules'
import { matchProgram } from '../src/services/import/match'
import { blockingIssues, collectWarnings, summarize } from '../src/services/import/review'
import { assignWeekdays } from '../src/services/import/service'
import { exerciseSeedRows } from '../src/services/library/seed'

async function main() {
  const root = resolve(__dirname, '..')
  const out = resolve(root, '../mobile/lib/demo')
  mkdirSync(out, { recursive: true })

  const fileName = 'five-day-program.docx'
  const text = await extractPlanText({
    buffer: readFileSync(resolve(root, 'src/services/import/__fixtures__/five-day-program-v2.docx')),
    fileName,
    mimeType: null,
  })
  const program = parsePlanTextWithRules(text)
  const rows = exerciseSeedRows()
  const library = rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, aliases: r.aliases, equipment: r.equipment }))
  const matches = matchProgram(program, library)
  const draft = { program, matches }

  const exercises = rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    movementPattern: r.movementPattern,
    muscleGroups: r.muscleGroups,
    equipment: r.equipment,
    rationale: r.rationale,
    focusCues: r.focusCues,
    demoUrl: null,
  }))
  const byId = new Map(exercises.map((e) => [e.id, e]))

  const importView = {
    id: 'demo-import',
    status: 'NEEDS_REVIEW',
    fileName,
    parser: 'claude-opus-5-5',
    createdAt: '2026-11-25T03:00:00.000Z',
    planId: null,
    error: null,
    draft,
    summary: summarize(draft),
    warnings: collectWarnings(draft),
    blockingIssues: blockingIssues(draft),
  }

  const weekdays = assignWeekdays(program)
  const days = [
    ...program.sessions.map((_, i) => ({ weekday: weekdays[i], kind: 'TRAINING' as const, index: i })),
    ...program.restWeekdays.filter((d) => !weekdays.includes(d)).map((d) => ({ weekday: d, kind: 'REST' as const, index: -1 })),
  ].sort((a, b) => a.weekday - b.weekday)

  const sessions = days.map((day, dayIndex) => {
    const id = `demo-s${dayIndex}`
    if (day.kind === 'REST') {
      return { id, planId: 'demo-plan', name: 'Rest & recovery', dayIndex, weekday: day.weekday, kind: 'REST', subtitle: null, note: program.guidance.restDayNote, estimatedMinutes: 0, focusAreas: [], options: null, exercises: [] }
    }
    const s = program.sessions[day.index]
    return {
      id,
      planId: 'demo-plan',
      name: s.name,
      dayIndex,
      weekday: day.weekday,
      kind: 'TRAINING',
      subtitle: s.subtitle,
      note: s.note,
      estimatedMinutes: s.estimatedMinutes ?? 60,
      focusAreas: [],
      options: s.supersets.length || s.swaps.length ? { supersets: s.supersets, swaps: s.swaps } : null,
      exercises: s.exercises.map((e, ei) => {
        const m = matches.find((x) => x.rowId === `s${day.index}e${ei}`)!
        const ex = byId.get(m.exerciseId!)!
        const alt = m.alternative?.exerciseId ? byId.get(m.alternative.exerciseId) ?? null : null
        const equipmentNote = e.equipmentOptions.length ? `Use ${e.equipmentOptions.join(' or ')}.` : null
        return {
          id: `${id}e${ei}`,
          exerciseId: ex.id,
          order: ei,
          sets: e.sets,
          repsMin: e.repsMin ?? 0,
          repsMax: e.repsMax ?? 0,
          restSeconds: e.restSeconds ?? 90,
          perSide: e.perSide,
          amrap: e.amrap,
          section: e.section,
          notes: [e.notes, equipmentNote].filter(Boolean).join(' ') || null,
          supersetGroup: null,
          suggestedWeightKg: null,
          exercise: ex,
          alternativeExercise: alt,
        }
      }),
    }
  })

  const plan = {
    id: 'demo-plan',
    name: program.name,
    description: program.goal,
    goal: program.goal,
    source: 'IMPORT',
    weeksTotal: Math.max(8, ...program.milestones.map((m) => m.weekEnd)),
    daysPerWeek: program.sessions.length,
    currentWeek: 1,
    startsOn: '2026-11-23',
    guidance: program.guidance,
    progressionRules: program.progression,
    milestones: program.milestones,
    sessions,
  }

  writeFileSync(resolve(out, 'v2-import.json'), JSON.stringify(importView))
  writeFileSync(resolve(out, 'v2-plan.json'), JSON.stringify(plan))
  writeFileSync(resolve(out, 'exercises.json'), JSON.stringify(exercises))
  console.log(`Demo data: ${sessions.length} days, ${matches.length} exercises, ${exercises.length} library entries`)
}

main()
