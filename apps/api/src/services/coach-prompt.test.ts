import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { planEdit } from './plan-edits.schema'

// The coach Edge Function describes plan edits to the model; it must cover every edit the API accepts.
describe('coach prompt', () => {
  it('describes every plan edit the API accepts, and no others', () => {
    const prompt = readFileSync(fileURLToPath(new URL('../../../../supabase/functions/coach/prompt.ts', import.meta.url)), 'utf8')
    const accepted = planEdit.options.map((o) => o.shape.type.value as string).sort()
    const listed = [...prompt.matchAll(/^- ([a-z]+\.[a-z]+):/gm)].map((m) => m[1]).sort()
    expect(listed).toEqual(accepted)
    const enumList = prompt.slice(prompt.indexOf('EDIT_TYPES = ['), prompt.indexOf('] as const'))
    for (const t of accepted) expect(enumList).toContain(`'${t}'`)
  })
})
