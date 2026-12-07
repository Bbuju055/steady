// Writes supabase/functions/draft-exercise/format.ts: the pose format (rig.ts) and a few
// reviewed figure specs that Claude drafts new figures from.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIGURE_SPECS } from '../../mobile/components/figure3d/specs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..')
const EXAMPLES = ['dumbbell-romanian-deadlift', 'dumbbell-row', 'bulgarian-split-squat', 'barbell-bench-press']

const rig = readFileSync(join(here, '..', 'src', 'services', 'figures', 'rig.ts'), 'utf8')
const examples = Object.fromEntries(EXAMPLES.map((slug) => [slug, FIGURE_SPECS[slug]]))
const out = `// Generated from apps/api/src/services/figures/rig.ts and the reviewed figure specs.
// Don't edit by hand: run \`pnpm --filter @steady/api edge:sync-draft\`.

export const RIG_SOURCE = ${JSON.stringify(rig)}

export const EXAMPLE_SPECS: Record<string, unknown> = ${JSON.stringify(examples, null, 2)}
`
writeFileSync(join(root, 'supabase', 'functions', 'draft-exercise', 'format.ts'), out)
console.log('draft-exercise/format.ts written')
