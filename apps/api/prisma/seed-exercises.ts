/**
 * Seeds Steady's exercise library (src/services/library/exercises.ts).
 * Idempotent: upserts by slug. `--sql` prints the same upsert as SQL instead.
 */
import { prisma } from '../src/db/client'
import { exerciseSeedRows, exerciseSeedSql } from '../src/services/library/seed'

async function main() {
  if (process.argv.includes('--sql')) {
    process.stdout.write(exerciseSeedSql())
    return
  }
  const rows = exerciseSeedRows()
  for (const { id, slug, ...data } of rows) {
    await prisma.exercise.upsert({ where: { slug }, update: data, create: { id, slug, ...data } })
  }
  console.log(`Seeded ${rows.length} exercises.`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
