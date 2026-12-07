import { EXERCISE_LIBRARY, type LibraryExercise } from './exercises'

/** Stable ids so plans, seeds and SQL agree across environments. */
export function libraryExerciseId(slug: string) {
  return `ex_${slug.replace(/-/g, '_')}`
}

export interface ExerciseSeedRow {
  id: string
  slug: string
  name: string
  aliases: string[]
  movementPattern: string
  muscleGroups: string[]
  equipment: string[]
  difficulty: LibraryExercise['difficulty']
  rationale: string
  focusCues: string[]
  alternativeIds: string[]
}

export function exerciseSeedRows(): ExerciseSeedRow[] {
  return EXERCISE_LIBRARY.map((e) => ({
    id: libraryExerciseId(e.slug),
    slug: e.slug,
    name: e.name,
    aliases: e.aliases,
    movementPattern: e.pattern,
    muscleGroups: e.muscles,
    equipment: e.equipment,
    difficulty: e.difficulty,
    rationale: e.rationale,
    focusCues: [...e.cues],
    alternativeIds: e.swaps.map(libraryExerciseId),
  }))
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`
const arr = (xs: string[]) => (xs.length ? `ARRAY[${xs.map(lit).join(',')}]::text[]` : `'{}'::text[]`)

/** Idempotent upsert SQL for the library, keyed on slug. */
export function exerciseSeedSql(): string {
  const values = exerciseSeedRows().map(
    (r) =>
      `(${lit(r.id)},${lit(r.slug)},${lit(r.name)},${arr(r.aliases)},${lit(r.movementPattern)},${arr(r.muscleGroups)},${arr(r.equipment)},${lit(r.difficulty)}::"Difficulty",${lit(r.rationale)},${arr(r.focusCues)},${arr(r.alternativeIds)},now())`
  )
  return `INSERT INTO "Exercise" ("id","slug","name","aliases","movementPattern","muscleGroups","equipment","difficulty","rationale","focusCues","alternativeIds","updatedAt") VALUES
${values.join(',\n')}
ON CONFLICT ("slug") DO UPDATE SET "name"=EXCLUDED."name","aliases"=EXCLUDED."aliases","movementPattern"=EXCLUDED."movementPattern","muscleGroups"=EXCLUDED."muscleGroups","equipment"=EXCLUDED."equipment","difficulty"=EXCLUDED."difficulty","rationale"=EXCLUDED."rationale","focusCues"=EXCLUDED."focusCues","alternativeIds"=EXCLUDED."alternativeIds","updatedAt"=now();
`
}
