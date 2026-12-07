import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { parsedProgramSchema, type ParsedProgram } from './schema'

/**
 * The JSON schema both parsers send as the output format.
 *
 * Structured outputs allow at most 16 union-typed fields, and ParsedProgram has many
 * optional values. So on the wire a missing string is "" and a missing number is -1,
 * leaving unions only where a whole object can be absent. fromWire() turns those back
 * into null before the result is validated against ParsedProgram.
 * zod v4 also writes safe-integer bounds into `description`; they are noise for the model.
 */
export function buildEdgeSchema(): unknown {
  const raw = JSON.parse(JSON.stringify(zodOutputFormat(parsedProgramSchema).schema)) as Record<string, unknown>
  return flattenNullables(inlineRefs(raw))
}

/**
 * zod v4 moves schemas it sees more than once into `$defs`. Each is small and the model reads
 * the schema better flat, so put every definition back where it is used.
 */
function inlineRefs(root: Record<string, unknown>): unknown {
  const defs = (root.$defs ?? {}) as Record<string, unknown>
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    const obj = node as Record<string, unknown>
    const ref = obj.$ref
    if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
      const { $ref: _ref, ...rest } = obj
      void _ref
      return walk({ ...(defs[ref.slice('#/$defs/'.length)] as Record<string, unknown>), ...rest })
    }
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(obj)) if (key !== '$defs') out[key] = walk(value)
    return out
  }
  return walk(root)
}

const SCALAR = new Set(['string', 'integer', 'number'])

function flattenNullables(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(flattenNullables)
  if (!node || typeof node !== 'object') return node
  const obj = node as Record<string, unknown>

  if (Array.isArray(obj.type) && obj.type.length === 2 && obj.type.includes('null')) {
    const scalar = obj.type.find((t) => t !== 'null') as string
    if (SCALAR.has(scalar)) {
      const missing = scalar === 'string' ? 'Empty string when the source does not say.' : '-1 when the source does not say.'
      const description = [cleanDescription(obj.description), missing].filter(Boolean).join(' ')
      return { type: scalar, description }
    }
  }
  const variants = obj.anyOf
  if (Array.isArray(variants) && variants.length === 2) {
    const nonNull = variants.find((v) => (v as { type?: string }).type !== 'null') as { type?: string } | undefined
    const hasNull = variants.some((v) => (v as { type?: string }).type === 'null')
    if (hasNull && nonNull?.type && SCALAR.has(nonNull.type)) {
      const missing = nonNull.type === 'string' ? 'Empty string when the source does not say.' : '-1 when the source does not say.'
      const description = [cleanDescription(obj.description), missing].filter(Boolean).join(' ')
      return { type: nonNull.type, description }
    }
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'description') {
      const cleaned = cleanDescription(value)
      if (cleaned) out.description = cleaned
    } else out[key] = flattenNullables(value)
  }
  return out
}

function cleanDescription(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.replace(/\n*\{minimum: -?\d+, maximum: \d+\}/g, '').trim() || undefined
}

const NULLABLE_STRINGS = new Set(['goal', 'section', 'notes', 'subtitle', 'note', 'when', 'dose', 'restDayNote', 'everyWeeks'])
const NULLABLE_NUMBERS = new Set(['restSeconds', 'dayNumber', 'weekday', 'estimatedMinutes', 'incrementLbCompound', 'incrementLbIsolation', 'stallWeeks'])

/** Turns the parser's wire output back into ParsedProgram (missing values become null). */
export function fromWire(value: unknown): ParsedProgram {
  return parsedProgramSchema.parse(restoreNulls(value))
}

function restoreNulls(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(restoreNulls)
  if (!node || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (NULLABLE_STRINGS.has(key) && typeof value === 'string') out[key] = value.trim() === '' ? null : value
    else if (NULLABLE_NUMBERS.has(key) && typeof value === 'number') out[key] = value < 0 ? null : value
    else out[key] = restoreNulls(value)
  }
  return out
}
