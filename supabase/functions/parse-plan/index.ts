// Supabase Edge Function: parse-plan
// Turns an import's plan text (or photos of the plan) into a ParsedProgram with Claude. The Anthropic key lives only
// in the project secret ANTHROPIC_API_KEY. JWT verification is on, and the function reads
// only an import the Steady API created for the caller: the API checks Pro (or the free
// first import) and the daily limit when it creates one, so calling this directly can't
// buy extra AI reads.
// prompt.ts and program-schema.json are generated from apps/api by
// `pnpm --filter @steady/api edge:sync`; don't edit them here.
import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0'
import schema from './program-schema.json' with { type: 'json' }
import {
  PARSE_MODEL,
  PHOTOS_PREFIX,
  buildParsePhotoInstructions,
  buildParseSystemPrompt,
  buildParseUserMessage,
  extractJsonObject,
} from './prompt.ts'

const SYSTEM = buildParseSystemPrompt(JSON.stringify(schema))

const MAX_CHARS = 200_000

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// The gateway has already verified the JWT signature. Also require a signed-in user,
// so the public anon key can't be used to run the parser. Returns that user's id.
function signedInUserId(req: Request): string | null {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    // Tokens issued to a connected app (they carry client_id) only work at the connector.
    if (payload.client_id) return null
    return payload.role === 'authenticated' && typeof payload.sub === 'string' ? payload.sub : null
  } catch {
    return null
  }
}

// Daily quota, so one account (or a burst of new ones) can't run up the AI bill.
// Counted in Postgres by claim_parse_slot (parse_quota migration), with the service role.
const USER_DAILY_LIMIT = Number(Deno.env.get('PARSE_DAILY_LIMIT') ?? '5')
const GLOBAL_DAILY_LIMIT = Number(Deno.env.get('PARSE_GLOBAL_DAILY_LIMIT') ?? '200')

async function rpc(name: string, args: Record<string, unknown>): Promise<Response> {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('quota store is not configured')
  return fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify(args),
  })
}

/** The slot id, 'limited' when over the quota, or 'unavailable' when the count can't be read. */
async function claimSlot(userId: string): Promise<number | 'limited' | 'unavailable'> {
  try {
    const res = await rpc('claim_parse_slot', { p_auth_id: userId, p_user_limit: USER_DAILY_LIMIT, p_global_limit: GLOBAL_DAILY_LIMIT })
    if (!res.ok) {
      console.error('parse-plan: quota check failed', res.status)
      return 'unavailable'
    }
    const slot = await res.json()
    return typeof slot === 'number' ? slot : 'limited'
  } catch (error) {
    console.error('parse-plan: quota check failed', error instanceof Error ? error.message : String(error))
    return 'unavailable'
  }
}

async function releaseSlot(slot: number) {
  await rpc('release_parse_slot', { p_slot_id: slot }).catch(() => undefined)
}

// Each import gets a few reads at most (a retry after a cut-off read is one more), and never
// two at once. Matches the API's PARSE_STALE_MS.
const MAX_READS_PER_IMPORT = 3
const READ_STALE_SECONDS = 180

async function claimImport(importId: string, userId: string): Promise<string | null | 'unavailable'> {
  try {
    const res = await rpc('claim_import_parse', {
      p_import_id: importId,
      p_auth_id: userId,
      p_max_attempts: MAX_READS_PER_IMPORT,
      p_stale_seconds: READ_STALE_SECONDS,
    })
    if (!res.ok) {
      console.error('parse-plan: import claim failed', res.status)
      return 'unavailable'
    }
    const text = await res.json()
    return typeof text === 'string' && text.trim() ? text : null
  } catch (error) {
    console.error('parse-plan: import claim failed', error instanceof Error ? error.message : String(error))
    return 'unavailable'
  }
}

async function releaseImport(importId: string) {
  await rpc('release_import_parse', { p_import_id: importId }).catch(() => undefined)
}

type Photo = { mimeType: string; data: string }
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

/** The photos of a claimed photo import, in order; null when they can't be read. */
async function importPhotos(importId: string): Promise<Photo[] | null> {
  try {
    const res = await rpc('import_photos', { p_import_id: importId })
    if (!res.ok) {
      console.error('parse-plan: photo read failed', res.status)
      return null
    }
    const rows = await res.json()
    if (!Array.isArray(rows)) return null
    const photos = rows.filter(
      (p): p is Photo => typeof p?.data === 'string' && p.data.length > 0 && PHOTO_TYPES.has(p?.mimeType),
    )
    return photos.length === rows.length && photos.length > 0 ? photos : null
  } catch (error) {
    console.error('parse-plan: photo read failed', error instanceof Error ? error.message : String(error))
    return null
  }
}

function userContent(text: string, photos: Photo[] | null) {
  if (!photos) return buildParseUserMessage(text)
  return [
    ...photos.map((p) => ({
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: p.mimeType as 'image/jpeg', data: p.data },
    })),
    { type: 'text' as const, text: buildParsePhotoInstructions(photos.length) },
  ]
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const userId = signedInUserId(req)
  if (!userId) return json({ error: 'Sign in to import a plan.' }, 401)

  const body = await req.json().catch(() => null)
  const importId = typeof body?.importId === 'string' ? body.importId : ''
  if (!importId) return json({ error: 'Start the import in Steady.' }, 400)

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'The parser is not configured.' }, 503)

  // Fails closed throughout: if a check can't run, the parser doesn't (the API falls back to
  // the basic parser).
  const text = await claimImport(importId, userId)
  if (text === 'unavailable') return json({ error: 'The parser is unavailable right now.' }, 503)
  if (text === null) return json({ error: 'This import is not waiting to be read.' }, 409)
  if (text.length > MAX_CHARS) return json({ error: 'This document is too long to import.' }, 413)

  const fromPhotos = text.startsWith(PHOTOS_PREFIX)
  const photos = fromPhotos ? await importPhotos(importId) : null
  if (fromPhotos && !photos) {
    await releaseImport(importId)
    return json({ error: 'The parser is unavailable right now.' }, 503)
  }

  const slot = await claimSlot(userId)
  if (slot === 'limited' || slot === 'unavailable') await releaseImport(importId)
  if (slot === 'limited') return json({ error: "You've reached today's import limit. Try again tomorrow." }, 429)
  if (slot === 'unavailable') return json({ error: 'The parser is unavailable right now.' }, 503)

  const client = new Anthropic({ apiKey })
  try {
    const response = await client.beta.messages
      .stream({
        model: PARSE_MODEL,
        max_tokens: 32000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: SYSTEM,
        messages: [{ role: 'user', content: userContent(text, photos) }],
      })
      .finalMessage()

    if (response.stop_reason === 'refusal') {
      return json({ error: fromPhotos ? 'The parser declined these photos.' : 'The parser declined this document.' }, 422)
    }
    if (response.stop_reason === 'max_tokens') return json({ error: 'The document is too long to parse in one pass.' }, 413)

    const block = response.content.find((b) => b.type === 'text')
    if (!block || block.type !== 'text') return json({ error: 'The parser returned no result.' }, 502)
    const program = extractJsonObject(block.text)
    if (!program) {
      console.error('parse-plan: reply was not JSON', block.text.length, 'chars')
      return json({ error: 'The parser returned something unreadable.' }, 502)
    }
    return json({ program, parser: `claude:${response.model}` })
  } catch (error) {
    // Nothing was produced, so don't count it against the person's quota, and let the API
    // try this import again.
    await releaseSlot(slot)
    await releaseImport(importId)
    if (error instanceof Anthropic.RateLimitError) return json({ error: 'The parser is busy. Try again shortly.' }, 429)
    if (error instanceof Anthropic.APIError) {
      console.error('parse-plan: Anthropic API error', error.status, error.message)
      return json({ error: `Parser error (${error.status}).` }, 502)
    }
    console.error('parse-plan: unexpected failure', error instanceof Error ? error.message : String(error))
    return json({ error: 'The parser failed.' }, 502)
  }
})
