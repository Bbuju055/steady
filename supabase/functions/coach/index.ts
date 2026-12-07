// Supabase Edge Function: coach
// A chat about the person's plan. The coach can look up exercises and propose plan edits; the
// app shows a proposal for approval and applies it through the API's versioned plan edits, so
// nothing changes without the person and every change can be undone. The Anthropic key lives
// only in the project secret ANTHROPIC_API_KEY. JWT verification is on.
import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0'
import { COACH_MODEL, COACH_SYSTEM, COACH_TOOLS, EDIT_TYPES, MAX_WATCHED } from './prompt.ts'

const API = Deno.env.get('STEADY_API_URL') ?? 'http://localhost:3000/api/v1'
const MAX_TURNS = 40
const MAX_MESSAGE_CHARS = 4000
const MAX_CONTEXT_CHARS = 80_000
const MAX_TOOL_ROUNDS = 4

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// The gateway has already verified the JWT signature. Also require a signed-in user, so the
// public anon key can't be used to run the coach. Returns that user's id.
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

// Daily quota, so one account (or a burst of new ones) can't run up the AI bill. Counted in
// Postgres by claim_coach_slot (coach_quota migration), with the service role, the same way
// parse-plan counts imports.
const USER_DAILY_LIMIT = Number(Deno.env.get('COACH_DAILY_LIMIT') ?? '30')
const GLOBAL_DAILY_LIMIT = Number(Deno.env.get('COACH_GLOBAL_DAILY_LIMIT') ?? '1000')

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

/** Steady Pro right now: true or false, or null when it can't be read. */
async function hasPro(userId: string): Promise<boolean | null> {
  try {
    const res = await rpc('has_pro', { p_auth_id: userId })
    if (!res.ok) return null
    const value = await res.json()
    return typeof value === 'boolean' ? value : null
  } catch {
    return null
  }
}

/** The slot id, 'limited' when over the quota, or 'unavailable' when the count can't be read. */
async function claimSlot(userId: string): Promise<number | 'limited' | 'unavailable'> {
  try {
    const res = await rpc('claim_coach_slot', { p_auth_id: userId, p_user_limit: USER_DAILY_LIMIT, p_global_limit: GLOBAL_DAILY_LIMIT })
    if (!res.ok) {
      console.error('coach: quota check failed', res.status)
      return 'unavailable'
    }
    const slot = await res.json()
    return typeof slot === 'number' ? slot : 'limited'
  } catch (error) {
    console.error('coach: quota check failed', error instanceof Error ? error.message : String(error))
    return 'unavailable'
  }
}

async function releaseSlot(slot: number) {
  await rpc('release_coach_slot', { p_slot_id: slot }).catch(() => undefined)
}

type Turn = { role: 'user' | 'assistant'; content: string }

function readTurns(value: unknown): Turn[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TURNS) return null
  const turns: Turn[] = []
  for (const t of value) {
    if (!t || (t.role !== 'user' && t.role !== 'assistant') || typeof t.content !== 'string') return null
    const content = t.content.trim().slice(0, MAX_MESSAGE_CHARS)
    if (!content) return null
    turns.push({ role: t.role, content })
  }
  return turns.at(-1)?.role === 'user' && turns[0].role === 'user' ? turns : null
}

async function searchExercises(query: string, auth: string) {
  const res = await fetch(`${API}/exercises?q=${encodeURIComponent(query)}&limit=8`, { headers: { authorization: auth } })
  if (!res.ok) return { error: `Search failed (${res.status}).` }
  const found = (await res.json()) as { id: string; name: string; equipment?: string[]; movementPattern?: string | null }[]
  return found.map((e) => ({ id: e.id, name: e.name, equipment: e.equipment ?? [], pattern: e.movementPattern ?? null }))
}

type Proposal = { summary: string; edits: { type: string }[] }

function readProposal(input: unknown): Proposal | null {
  const p = input as Proposal
  if (!p || typeof p.summary !== 'string' || !Array.isArray(p.edits) || p.edits.length === 0) return null
  if (!p.edits.every((e) => e && typeof e === 'object' && (EDIT_TYPES as readonly string[]).includes(e.type))) return null
  return { summary: p.summary.trim(), edits: p.edits }
}

type WatchProposal = { summary: string; exerciseIds: string[] }

function readWatch(input: unknown): WatchProposal | null {
  const p = input as WatchProposal
  if (!p || typeof p.summary !== 'string' || !p.summary.trim() || !Array.isArray(p.exerciseIds)) return null
  const ids = [...new Set(p.exerciseIds)]
  if (ids.length > MAX_WATCHED || !ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)) return null
  return { summary: p.summary.trim(), exerciseIds: ids }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const userId = signedInUserId(req)
  if (!userId) return json({ error: 'Sign in to talk to the coach.' }, 401)
  const auth = req.headers.get('authorization')!

  const body = await req.json().catch(() => null)
  const turns = readTurns(body?.messages)
  if (!turns) return json({ error: 'Send the conversation as messages, starting and ending with the person.' }, 400)
  const context = JSON.stringify(body?.context ?? {})
  if (context.length > MAX_CONTEXT_CHARS) return json({ error: 'Your plan is too large to send to the coach.' }, 413)

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'The coach is not configured.' }, 503)
  // Steady Pro only. Fails closed, like the quota below.
  const pro = await hasPro(userId)
  if (pro === null) return json({ error: 'The coach is unavailable right now.' }, 503)
  if (!pro) return json({ error: 'The coach is part of Steady Pro.', code: 'PRO_REQUIRED' }, 402)

  // Fails closed: if the quota can't be checked, the coach doesn't run.
  const slot = await claimSlot(userId)
  if (slot === 'limited') return json({ error: "You've reached today's coach limit. Try again tomorrow." }, 429)
  if (slot === 'unavailable') return json({ error: 'The coach is unavailable right now.' }, 503)

  const client = new Anthropic({ apiKey })

  const system = [
    { type: 'text' as const, text: COACH_SYSTEM, cache_control: { type: 'ephemeral' as const } },
    { type: 'text' as const, text: `The person's plan and recent training (JSON):\n${context}`, cache_control: { type: 'ephemeral' as const } },
  ]
  const messages: Anthropic.Beta.BetaMessageParam[] = turns.map((t) => ({ role: t.role, content: t.content }))
  let proposal: Proposal | null = null
  let watch: WatchProposal | null = null
  // Once a model call has succeeded the message has cost money, so a later failure keeps the slot.
  let charged = false

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await client.beta.messages
        .stream({
          model: COACH_MODEL,
          max_tokens: 16000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'medium' },
          system,
          tools: COACH_TOOLS as unknown as Anthropic.Beta.BetaTool[],
          messages,
        })
        .finalMessage()
      charged = true

      if (response.stop_reason === 'refusal') return json({ reply: "I can't help with that one. Ask me about your training or your plan.", proposal: null, watch: null })
      const text = response.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n').trim()
      if (response.stop_reason !== 'tool_use') {
        return json({ reply: text || proposal?.summary || watch?.summary || 'Sorry, I lost my train of thought. Ask me again?', proposal, watch })
      }

      messages.push({ role: 'assistant', content: response.content })
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
      for (const block of response.content) {
        if (block.type !== 'tool_use') continue
        if (block.name === 'search_exercises') {
          const query = typeof (block.input as { query?: unknown }).query === 'string' ? (block.input as { query: string }).query : ''
          results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(await searchExercises(query, auth)) })
        } else if (block.name === 'propose_plan_changes') {
          const read = readProposal(block.input)
          if (read) proposal = read
          results.push(
            read
              ? { type: 'tool_result', tool_use_id: block.id, content: 'Shown to the person. They will approve or decline it in the app.' }
              : { type: 'tool_result', tool_use_id: block.id, content: 'That proposal was malformed: every edit needs a known type.', is_error: true },
          )
        } else if (block.name === 'propose_watch') {
          const read = readWatch(block.input)
          if (read) watch = read
          results.push(
            read
              ? { type: 'tool_result', tool_use_id: block.id, content: 'Shown to the person. They will approve or decline it in the app.' }
              : { type: 'tool_result', tool_use_id: block.id, content: `That was malformed: send a summary and at most ${MAX_WATCHED} exerciseIds.`, is_error: true },
          )
        } else {
          results.push({ type: 'tool_result', tool_use_id: block.id, content: 'Unknown tool.', is_error: true })
        }
      }
      messages.push({ role: 'user', content: results })
    }
    return json({ reply: proposal?.summary || watch?.summary || 'That took too many steps. Try asking more simply?', proposal, watch })
  } catch (error) {
    // Nothing was spent, so the person keeps their message for today.
    if (!charged) await releaseSlot(slot)
    if (error instanceof Anthropic.RateLimitError) return json({ error: 'The coach is busy. Try again shortly.' }, 429)
    if (error instanceof Anthropic.APIError) {
      console.error('coach: Anthropic API error', error.status, error.message)
      return json({ error: `Coach error (${error.status}).` }, 502)
    }
    console.error('coach: unexpected failure', error instanceof Error ? error.message : String(error))
    return json({ error: 'The coach failed. Try again.' }, 502)
  }
})
