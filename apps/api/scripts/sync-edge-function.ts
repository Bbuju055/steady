// Copies the shared parse prompt and the ParsedProgram JSON schema into the
// parse-plan Edge Function so both parsers stay identical. A test fails if they drift.
import { copyFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildEdgeSchema } from '../src/services/import/edge-schema'

const root = resolve(__dirname, '..')
const fnDir = resolve(root, '../../supabase/functions/parse-plan')

copyFileSync(resolve(root, 'src/services/import/prompt.ts'), resolve(fnDir, 'prompt.ts'))
writeFileSync(resolve(fnDir, 'program-schema.json'), JSON.stringify(buildEdgeSchema()) + '\n')
console.log('Synced prompt.ts and program-schema.json into supabase/functions/parse-plan')
