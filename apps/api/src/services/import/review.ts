import { WEEKDAYS, type ParsedProgram } from './schema'
import type { RowMatch } from './match'

/**
 * What the review screen shows: the parsed program, how each row matched, and the
 * warnings worth the user's attention before approving.
 */

export interface ImportWarning {
  path: string
  message: string
}

export interface ImportDraft {
  program: ParsedProgram
  matches: RowMatch[]
}

export interface ImportSummary {
  sessions: number
  restDays: number
  exercises: number
  matched: number
  needsConfirmation: number
  unmatched: number
}

export function summarize(draft: ImportDraft): ImportSummary {
  const exercises = draft.program.sessions.reduce((n, s) => n + s.exercises.length, 0)
  return {
    sessions: draft.program.sessions.length,
    restDays: draft.program.restWeekdays.length,
    exercises,
    matched: draft.matches.filter((m) => m.status === 'matched').length,
    needsConfirmation: draft.matches.filter((m) => m.status === 'suggested').length,
    unmatched: draft.matches.filter((m) => m.status === 'unmatched').length,
  }
}

export function collectWarnings(draft: ImportDraft): ImportWarning[] {
  const warnings: ImportWarning[] = []
  const { program } = draft
  const usedWeekdays = new Map<number, string>()

  program.sessions.forEach((s, si) => {
    if (s.weekday === null) {
      warnings.push({ path: `sessions.${si}.weekday`, message: `“${s.name}” has no weekday. Pick one or it follows the previous session.` })
    } else if (usedWeekdays.has(s.weekday)) {
      warnings.push({
        path: `sessions.${si}.weekday`,
        message: `“${s.name}” and “${usedWeekdays.get(s.weekday)}” are both on ${WEEKDAYS[s.weekday]}.`,
      })
    } else {
      usedWeekdays.set(s.weekday, s.name)
    }
    if (program.restWeekdays.includes(s.weekday ?? -1)) {
      warnings.push({ path: `sessions.${si}.weekday`, message: `“${s.name}” falls on a rest day.` })
    }
    if (s.exercises.length === 0) warnings.push({ path: `sessions.${si}`, message: `“${s.name}” has no exercises.` })
    s.exercises.forEach((e, ei) => {
      if (e.sets < 1 || e.sets > 12) warnings.push({ path: `sessions.${si}.exercises.${ei}.sets`, message: `Check the sets for ${e.name}.` })
      if (!e.amrap && (e.repsMax < 1 || e.repsMax > 100)) {
        warnings.push({ path: `sessions.${si}.exercises.${ei}.reps`, message: `Check the reps for ${e.name}.` })
      }
    })
  })

  for (const m of draft.matches) {
    if (m.status === 'suggested') warnings.push({ path: `matches.${m.rowId}`, message: `Is “${m.writtenName}” the same as ${m.candidates[0]?.name}?` })
    if (m.status === 'unmatched') warnings.push({ path: `matches.${m.rowId}`, message: `“${m.writtenName}” isn’t in the library yet. It will be added as your own exercise.` })
  }
  return warnings
}

/** Rows the user must look at before approving. Unmatched rows are fine: they become custom exercises. */
export function blockingIssues(draft: ImportDraft): string[] {
  const issues: string[] = []
  if (draft.program.sessions.length === 0) issues.push('No training sessions were found.')
  if (draft.program.sessions.every((s) => s.exercises.length === 0)) issues.push('No exercises were found.')
  const pending = draft.matches.filter((m) => m.status === 'suggested').length
  if (pending) issues.push(`${pending} exercise match${pending === 1 ? '' : 'es'} need${pending === 1 ? 's' : ''} confirming.`)
  return issues
}
