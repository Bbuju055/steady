// Supabase Edge Function: read-week
// "Steady reads your week". The app's rules engine decides whether there is one thing worth saying
// and sends that signal with its facts; this function phrases it as one line in Steady's voice,
// remembers it, and returns it. It never decides training changes. If anything fails, it returns
// text: null and the app shows its hand-written line for the same signal. The Anthropic key lives
// only in the project secret ANTHROPIC_API_KEY. JWT verification is on.
//
// POST { action: "line", day, moment, kind, factsKey, facts, fallback } -> { id, text, source }
// fallback is the app's own template line for the signal; it is saved and returned when the
// model's line fails the voice check, so what's remembered is what the person saw.
// POST { action: "feedback", id, feedback: "not_useful" }      -> { ok }
// POST { action: "letter", day, summary }                      -> { id, text, source, calls }
// The weekly letter for the finished week summary.weekOf. The week's calls are scored here
// against the summary; Opus writes the letter; the hand-written letter covers any failure.
import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0'
import { letterFacts, letterProblem, letterWorthWriting, maxLetterChars, readSummary, scoreCalls, templateLetter, weekDays, weekdayName, type ShownLine, type WeekSummary } from './letter.ts'
import { buildLetterMessage, buildLineMessage, LETTER_MODEL, LETTER_SYSTEM, LINE_MODEL, LINE_SYSTEM } from './prompt.ts'
import { voiceProblem, type FactValue } from './voice.ts'

const KINDS = new Set([
  'post_record', 'post_climb', 'post_easy_again', 'post_week_complete', 'post_hard', 'post_baseline',
  'post_watch',
  'pre_first', 'pre_comeback', 'pre_stall', 'pre_add_weight', 'pre_last_hard', 'pre_watch',
  'pre_readiness_low', 'pre_short_sleep',
  'rest_week_done', 'rest_next_tomorrow',
])
const MOMENTS = new Set(['pre', 'post', 'rest'])
const MAX_FACTS_CHARS = 2000
const USER_DAILY_LIMIT = Number(Deno.env.get('LINE_DAILY_LIMIT') ?? '8')
const GLOBAL_DAILY_LIMIT = Number(Deno.env.get('LINE_GLOBAL_DAILY_LIMIT') ?? '3000')

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// The gateway has already verified the JWT signature. Also require a signed-in user, so the public
// anon key can't be used to run it. Returns that user's id.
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

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('line store is not configured')
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify(args),
  })
  if (!res.ok) throw new Error(`${name} failed (${res.status})`)

  const body = await res.text()
  return (body.trim() ? JSON.parse(body) : null) as T
}

/** Flat facts only: short strings, finite numbers, booleans, null. */
function readFacts(value: unknown): Record<string, FactValue> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const out: Record<string, FactValue> = {}
  for (const [k, v] of Object.entries(value)) {
    if (!/^[a-zA-Z]{1,30}$/.test(k)) return null
    if (v === null || typeof v === 'boolean') out[k] = v
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof v === 'string' && v.length <= 120) out[k] = v
    else return null
  }
  return JSON.stringify(out).length <= MAX_FACTS_CHARS ? out : null
}

type LineInput = { kind: string; moment: string; facts: Record<string, FactValue>; recent: { day: string; kind: string; text: string }[] }

async function phrase(client: Anthropic, input: LineInput, rejected?: { text: string; problem: string }) {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: buildLineMessage(input) }]
  if (rejected) {
    messages.push({ role: 'assistant', content: rejected.text })
    messages.push({ role: 'user', content: `That line can't be shown (${rejected.problem}). Write a new one that follows every rule.` })
  }
  const response = await client.messages.create({
    model: LINE_MODEL,
    max_tokens: 2000,
    output_config: { effort: 'low' },
    system: [{ type: 'text', text: LINE_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages,
  })
  if (response.stop_reason !== 'end_turn') return null
  const text = response.content.find((b) => b.type === 'text')
  return text && text.type === 'text' ? text.text.trim() : null
}

/** The summary as the model sees it: weekday names instead of dates. */
function forModel(summary: WeekSummary) {
  return {
    ...summary,
    weekOf: undefined,
    sessions: summary.sessions.map(({ day, ...rest }) => ({ weekday: weekdayName(day), ...rest })),
    records: summary.records.map(({ day, ...rest }) => ({ weekday: weekdayName(day), ...rest })),
    watched: summary.watched?.map((w) => ({ ...w, thisWeek: w.thisWeek.map(({ day, ...rest }) => ({ weekday: weekdayName(day), ...rest })) })),
  }
}

async function writeLetter(client: Anthropic, message: string, rejected?: { text: string; problem: string }) {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: message }]
  if (rejected) {
    messages.push({ role: 'assistant', content: rejected.text })
    messages.push({ role: 'user', content: `That letter can't be shown (${rejected.problem}). Write a new one that follows every rule.` })
  }
  const response = await client.messages.create({
    model: LETTER_MODEL,
    max_tokens: 4000,
    output_config: { effort: 'medium' },
    system: [{ type: 'text', text: LETTER_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages,
  })
  if (response.stop_reason !== 'end_turn') return null
  const text = response.content.find((b) => b.type === 'text')
  return text && text.type === 'text' ? text.text.trim() : null
}

async function letter(userId: string, body: Record<string, unknown>): Promise<Response> {
  const today = typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null
  const summary = readSummary(body.summary)
  if (!today || !summary) return json({ error: 'Send day and summary.' }, 400)
  const days = weekDays(summary.weekOf)
  if (days[6] >= today) return json({ error: 'That week is not over yet.' }, 400)
  if (!letterWorthWriting(summary)) return json({ id: null, text: null, source: 'quiet', calls: [] })

  let lines: (ShownLine & { moment: string })[] = []
  try {
    const from = new Date(Date.parse(`${summary.weekOf}T00:00:00Z`) - 35 * 86_400_000).toISOString().slice(0, 10)
    lines = await rpc('coach_lines_between', { p_auth_id: userId, p_from: from, p_to: days[6] })
  } catch (error) {
    console.error('read-week: letter lines failed', error instanceof Error ? error.message : String(error))
  }
  const calls = scoreCalls(summary, lines.filter((l) => l.moment !== 'week'))
  const earlier = lines.filter((l) => l.moment === 'week' && l.day < summary.weekOf && l.text).reverse().slice(0, 3).map((l) => ({ weekOf: l.day, text: l.text! }))
  const facts = letterFacts(summary, calls)
  const fallback = templateLetter(summary, calls)
  const publicCalls = calls.map((c) => ({ day: c.day, kind: c.kind, said: c.said, outcome: c.outcome }))

  let claim: { id: number; text?: string | null; claimed?: boolean } | null
  try {
    claim = await rpc('claim_coach_line', {
      p_auth_id: userId, p_day: summary.weekOf, p_moment: 'week', p_kind: 'weekly_letter', p_facts_key: 'v1', p_facts: { done: summary.done, planned: summary.planned },
      p_user_limit: USER_DAILY_LIMIT, p_global_limit: GLOBAL_DAILY_LIMIT,
    })
  } catch (error) {
    console.error('read-week: letter claim failed', error instanceof Error ? error.message : String(error))
    return json({ id: null, text: fallback, source: 'template', calls: publicCalls })
  }
  if (!claim) return json({ id: null, text: fallback, source: 'template', calls: publicCalls })
  if (!claim.claimed) return json({ id: claim.id, text: claim.text ?? fallback, source: 'saved', calls: publicCalls })

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) {
    await rpc('release_coach_line', { p_id: claim.id }).catch(() => undefined)
    return json({ id: null, text: fallback, source: 'template', calls: publicCalls })
  }
  try {
    const client = new Anthropic({ apiKey })
    const message = buildLetterMessage({ summary: forModel(summary), calls: calls.map(({ said, outcome, happened, kind }) => ({ kind, said, outcome, happened })), earlier })
    let text = await writeLetter(client, message)
    let problem = text ? letterProblem(text, facts, maxLetterChars(summary)) : 'no text'
    if (problem && text) {
      console.warn('read-week: retrying letter', problem)
      text = await writeLetter(client, message, { text, problem })
      problem = text ? letterProblem(text, facts, maxLetterChars(summary)) : 'no text'
    }
    if (problem) {
      console.warn('read-week: letter rejected', problem)
      await rpc('fill_coach_line', { p_id: claim.id, p_text: fallback, p_source: `template:${problem.slice(0, 60)}` })
      return json({ id: claim.id, text: fallback, source: 'template', calls: publicCalls })
    }
    await rpc('fill_coach_line', { p_id: claim.id, p_text: text, p_source: 'model' })
    return json({ id: claim.id, text, source: 'model', calls: publicCalls })
  } catch (error) {
    console.error('read-week: letter failed', error instanceof Error ? error.message : String(error))
    await rpc('release_coach_line', { p_id: claim.id }).catch(() => undefined)
    return json({ id: null, text: fallback, source: 'template', calls: publicCalls })
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const userId = signedInUserId(req)
  if (!userId) return json({ error: 'Sign in first.' }, 401)
  const body = await req.json().catch(() => null)

  if (body?.action === 'feedback') {
    const id = Number(body.id)
    if (!Number.isSafeInteger(id) || body.feedback !== 'not_useful') return json({ error: 'Bad feedback.' }, 400)
    try {
      await rpc('mark_coach_line', { p_id: id, p_auth_id: userId, p_feedback: 'not_useful' })
      return json({ ok: true })
    } catch (error) {
      console.error('read-week: feedback failed', error instanceof Error ? error.message : String(error))
      return json({ error: 'Could not save that.' }, 503)
    }
  }

  const pro = await rpc<boolean>('has_pro', { p_auth_id: userId }).catch(() => null)
  if (pro === null) return json({ error: 'Unavailable right now.' }, 503)
  if (!pro) return json({ error: 'The coach is part of Steady Pro.', code: 'PRO_REQUIRED' }, 402)

  if (body?.action === 'letter') return letter(userId, body)

  const day = typeof body?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null
  const moment = MOMENTS.has(body?.moment) ? (body.moment as string) : null
  const kind = KINDS.has(body?.kind) ? (body.kind as string) : null
  const factsKey = typeof body?.factsKey === 'string' && body.factsKey.length <= 600 ? body.factsKey : null
  const facts = readFacts(body?.facts)
  if (!day || !moment || !kind || !factsKey || !facts) return json({ error: 'Send day, moment, kind, factsKey and facts.' }, 400)
  const fallback = typeof body?.fallback === 'string' && !voiceProblem(body.fallback, facts, kind) ? body.fallback.trim() : null

  let claim: { id: number; text?: string | null; claimed?: boolean } | null
  try {
    claim = await rpc('claim_coach_line', {
      p_auth_id: userId, p_day: day, p_moment: moment, p_kind: kind, p_facts_key: factsKey, p_facts: facts,
      p_user_limit: USER_DAILY_LIMIT, p_global_limit: GLOBAL_DAILY_LIMIT,
    })
  } catch (error) {
    console.error('read-week: claim failed', error instanceof Error ? error.message : String(error))
    return json({ id: null, text: null, source: 'unavailable' })
  }
  if (!claim) return json({ id: null, text: null, source: 'limited' })
  if (!claim.claimed) return json({ id: claim.id, text: claim.text ?? null, source: 'saved' })

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) {
    await rpc('release_coach_line', { p_id: claim.id }).catch(() => undefined)
    return json({ id: null, text: null, source: 'unavailable' })
  }

  try {
    const recent = await rpc<{ day: string; kind: string; text: string }[]>('recent_coach_lines', { p_auth_id: userId, p_limit: 6 }).catch(() => [])
    const client = new Anthropic({ apiKey })
    const input = { kind, moment, facts, recent }
    let text = await phrase(client, input)
    let problem = text ? voiceProblem(text, facts, kind) : 'no text'

    if (problem && text) {
      console.warn('read-week: retrying line', kind, problem)
      text = await phrase(client, input, { text, problem })
      problem = text ? voiceProblem(text, facts, kind) : 'no text'
    }
    if (problem) {
      console.warn('read-week: line rejected', kind, problem)
      await rpc('fill_coach_line', { p_id: claim.id, p_text: fallback, p_source: `template:${problem.slice(0, 60)}` })
      return json({ id: claim.id, text: fallback, source: 'template' })
    }
    await rpc('fill_coach_line', { p_id: claim.id, p_text: text, p_source: 'model' })
    return json({ id: claim.id, text, source: 'model' })
  } catch (error) {
    console.error('read-week: line failed', error instanceof Error ? error.message : String(error))
    await rpc('release_coach_line', { p_id: claim.id }).catch(() => undefined)
    return json({ id: null, text: null, source: 'unavailable' })
  }
})
