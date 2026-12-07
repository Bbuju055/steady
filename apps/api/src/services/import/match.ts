import type { ParsedProgram } from './schema'

/**
 * Matches written exercise names to the library. Matching is conservative on purpose:
 * a confident match is auto-accepted, a plausible one is suggested for the user to
 * confirm, and anything else stays unmatched (it becomes a custom exercise on approval).
 */

export interface MatchableExercise {
  id: string
  slug: string
  name: string
  aliases: string[]
  equipment: string[]
}

export interface MatchCandidate {
  exerciseId: string
  name: string
  score: number
}

export type MatchStatus = 'matched' | 'suggested' | 'unmatched'

export interface ExerciseMatch {
  status: MatchStatus
  exerciseId: string | null
  confidence: number
  candidates: MatchCandidate[]
}

export interface RowMatch extends ExerciseMatch {
  rowId: string
  writtenName: string
  alternative: (ExerciseMatch & { writtenName: string }) | null
}

export const AUTO_ACCEPT = 0.86
export const SUGGEST = 0.55

const ABBREVIATIONS: Record<string, string> = {
  db: 'dumbbell',
  dbs: 'dumbbell',
  bb: 'barbell',
  kb: 'kettlebell',
  ez: 'ez',
  ohp: 'overhead press',
  rdl: 'romanian deadlift',
  rdls: 'romanian deadlift',
  bss: 'bulgarian split squat',
  sa: 'single arm',
  '1': 'single',
  one: 'single',
}

/** Words that describe a setup rather than a different exercise. */
const NOISE = new Set(['machine', 'the', 'a', 'with', 'on', 'of', 'degree', 'deg', 'standing', 'flat', 'low', 'high', 'to', 'grip', '45'])

function singular(word: string) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y'
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

export function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\(([^)]*)\)/g, ' $1 ')
    .replace(/(\d+)\s*°/g, '$1 degree')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .flatMap((w) => (ABBREVIATIONS[w] ?? w).split(' '))
    .map(singular)
    .join(' ')
    .replace(/\b(pull|step|chin|push|curl) ups?\b/g, '$1up')
    .replace(/\bpull downs?\b/g, 'pulldown')
    .replace(/\bpull apart\b/g, 'pullapart')
    .replace(/\bwood chop\b/g, 'woodchop')
    .replace(/\bdead bug\b/g, 'deadbug')
    .replace(/\bbird dog\b/g, 'birddog')
    .replace(/\btricep\b/g, 'tricep')
}

function tokens(normalized: string) {
  return new Set(normalized.split(' ').filter((t) => t && !NOISE.has(t)))
}

function similarity(a: string, b: string): number {
  if (a === b) return 1
  const ta = tokens(a)
  const tb = tokens(b)
  if (ta.size === 0 || tb.size === 0) return 0
  let shared = 0
  for (const t of ta) if (tb.has(t)) shared++

  const dice = (2 * shared) / (ta.size + tb.size)

  const containsAll = tb.size >= 2 && [...tb].every((t) => ta.has(t))
  return containsAll ? Math.max(dice, 0.7 + 0.3 * dice) : dice
}

export function buildMatcher(library: MatchableExercise[]) {
  const entries = library.map((ex) => ({
    ex,
    names: [ex.name, ex.slug.replace(/-/g, ' '), ...ex.aliases].map(normalizeName),
  }))

  return function match(writtenName: string): ExerciseMatch {
    const target = normalizeName(writtenName)
    const scored = entries
      .map(({ ex, names }) => ({
        exerciseId: ex.id,
        name: ex.name,
        score: Math.min(1, Math.max(...names.map((n) => similarity(target, n)))),
      }))
      .sort((a, b) => b.score - a.score)

    const top = scored[0]
    const runnerUp = scored[1]
    const candidates = scored.filter((c) => c.score >= 0.3).slice(0, 4)
    if (!top || top.score < SUGGEST) return { status: 'unmatched', exerciseId: null, confidence: top?.score ?? 0, candidates }

    // A tie between two different exercises is never auto-accepted.
    const ambiguous = runnerUp && top.score - runnerUp.score < 0.04 && runnerUp.score >= AUTO_ACCEPT
    if (top.score >= AUTO_ACCEPT && !ambiguous) {
      return { status: 'matched', exerciseId: top.exerciseId, confidence: top.score, candidates }
    }
    return { status: 'suggested', exerciseId: top.exerciseId, confidence: top.score, candidates }
  }
}

export function rowId(sessionIndex: number, exerciseIndex: number) {
  return `s${sessionIndex}e${exerciseIndex}`
}

export function matchProgram(program: ParsedProgram, library: MatchableExercise[]): RowMatch[] {
  const match = buildMatcher(library)
  const out: RowMatch[] = []
  program.sessions.forEach((session, si) => {
    session.exercises.forEach((ex, ei) => {
      const primary = match(ex.name)
      const altName = ex.alternatives[0]
      out.push({
        rowId: rowId(si, ei),
        writtenName: ex.name,
        ...primary,
        alternative: altName ? { writtenName: altName, ...match(altName) } : null,
      })
    })
  })
  return out
}
