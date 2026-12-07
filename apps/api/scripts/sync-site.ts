/**
 * Copies apps/api/src/legal/home-page.html into the API as a string, so the server can serve the home page
 * at / without reading files at runtime. Run after editing the page:
 *   pnpm --filter @steady/api site:sync
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..', '..', '..')
const html = readFileSync(join(root, 'apps', 'api', 'src', 'legal', 'home-page.html'), 'utf8')
const out = `// Generated from apps/api/src/legal/home-page.html by scripts/sync-site.ts. Do not edit.\nexport const HOME_PAGE_HTML = ${JSON.stringify(html)}\n`
writeFileSync(join(root, 'apps', 'api', 'src', 'legal', 'home-page.ts'), out)
