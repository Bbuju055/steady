/**
 * Copies apps/api/src/legal/privacy-policy.html into the API as a string, so the server can serve it
 * at /privacy without reading files at runtime. Run after editing the policy:
 *   pnpm --filter @steady/api privacy:sync
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..', '..', '..')
const html = readFileSync(join(root, 'apps', 'api', 'src', 'legal', 'privacy-policy.html'), 'utf8')
const out = `// Generated from apps/api/src/legal/privacy-policy.html by scripts/sync-privacy.ts. Do not edit.\nexport const PRIVACY_POLICY_HTML = ${JSON.stringify(html)}\n`
writeFileSync(join(root, 'apps', 'api', 'src', 'legal', 'privacy-policy.ts'), out)
