import Anthropic from '@anthropic-ai/sdk'
import { ZodError } from 'zod'
import { buildEdgeSchema, fromWire } from './edge-schema'
import type { ParsedProgram } from './schema'
import { PARSE_MODEL, buildParsePhotoInstructions, buildParseSystemPrompt, buildParseUserMessage, extractJsonObject } from './prompt'
import type { PlanPhoto } from './photos'

export interface LlmParseResult {
  program: ParsedProgram
  parser: string
}

export class LlmParseError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message)
  }
}

/**
 * Parses plan text with Claude. Two ways to reach it:
 * - ANTHROPIC_API_KEY set on the API host: call the Messages API directly.
 * - Otherwise, the Supabase Edge Function `parse-plan`, which holds the key as a
 *   project secret. The caller's Supabase access token is forwarded with the import's id;
 *   the function reads only an import this API created (and so already allowed).
 * Returns null when neither is configured, so the caller can fall back to rules.
 */
export async function parseWithClaude(
  planText: string,
  opts: { accessToken?: string; importId?: string; photos?: PlanPhoto[] } = {}
): Promise<LlmParseResult | null> {
  if (process.env.ANTHROPIC_API_KEY) return parseDirect(planText, opts.photos)
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '')
  if (supabaseUrl && opts.accessToken && opts.importId) return parseViaEdgeFunction(supabaseUrl, opts.importId, planText, opts.accessToken)
  return null
}

/** The user turn: the plan text, or the photos (in order) and how to read them. */
export function userContent(planText: string, photos?: PlanPhoto[]): Anthropic.Messages.MessageParam['content'] {
  if (!photos?.length) return buildParseUserMessage(planText)
  return [
    ...photos.map((p) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: p.mimeType, data: p.data.toString('base64') } })),
    { type: 'text' as const, text: buildParsePhotoInstructions(photos.length) },
  ]
}

async function parseDirect(planText: string, photos?: PlanPhoto[]): Promise<LlmParseResult> {
  const client = new Anthropic()
  try {
    const response = await client.beta.messages
      .stream({
      model: PARSE_MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: buildParseSystemPrompt(JSON.stringify(buildEdgeSchema())),
      messages: [{ role: 'user', content: userContent(planText, photos) as never }],
      })
      .finalMessage()

    if (response.stop_reason === 'refusal') throw new LlmParseError('The parser declined this document.', false)
    if (response.stop_reason === 'max_tokens') throw new LlmParseError('The document is too long to parse in one pass.', false)

    const text = response.content.find((b) => b.type === 'text')
    if (!text || text.type !== 'text') throw new LlmParseError('The parser returned no result.', true)
    const json = extractJsonObject(text.text)
    if (!json) throw new LlmParseError('The parser returned something unreadable.', true)
    return { program: fromWire(json), parser: `claude:${response.model}` }
  } catch (error) {
    if (error instanceof LlmParseError) throw error
    if (error instanceof Anthropic.RateLimitError) throw new LlmParseError('The parser is busy. Try again shortly.', true)
    if (error instanceof Anthropic.APIConnectionError) throw new LlmParseError('Could not reach the parser.', true)
    if (error instanceof Anthropic.APIError) throw new LlmParseError(`Parser error (${error.status}).`, (error.status ?? 500) >= 500)
    throw new LlmParseError('The parser returned something unreadable.', true)
  }
}

async function parseViaEdgeFunction(supabaseUrl: string, importId: string, planText: string, accessToken: string): Promise<LlmParseResult> {
  let res: Response
  try {
    res = await fetch(`${supabaseUrl}/functions/v1/parse-plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },

      body: JSON.stringify({ importId, text: planText }),
      signal: AbortSignal.timeout(150_000),
    })
  } catch {
    throw new LlmParseError('Could not reach the parser.', true)
  }
  const body = (await res.json().catch(() => null)) as { program?: unknown; parser?: string; error?: string } | null
  if (!res.ok || !body?.program) {
    throw new LlmParseError(body?.error ?? `Parser error (${res.status}).`, res.status >= 500 || res.status === 429)
  }
  try {
    return { program: fromWire(body.program), parser: body.parser ?? 'claude:edge' }
  } catch (error) {
    if (!(error instanceof ZodError)) throw error
    // Logged so a format mismatch can be fixed; the issues list paths, not plan content.
    console.warn('parse-plan reply did not match ParsedProgram', error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`))
    throw new LlmParseError("The parser's answer didn't match the plan format.", true)
  }
}
