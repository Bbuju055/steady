// The voice check for "Steady reads your week". Pure TypeScript with no imports, so the Edge
// Function, the API tests and the app's template tests all run the same rules.
//
// A line fails when it sounds like a fitness app, gives advice about life, makes a health claim,
// runs long, or states a number the facts don't contain. A failed line is never shown; the app
// falls back to a hand-written template.

export const BANNED_PHRASES: readonly string[] = [

  'crush it', 'crushed it', 'crushing it', 'beast mode', 'gains', "let's go", 'killing it', 'no pain no gain',
  'go hard or go home', 'leave it all on the floor', 'grind', 'hustle', 'warrior', 'smash it',
  'get after it', 'dominate', 'beast',

  'no excuses', 'earn your rest', 'you should have', 'you need to', 'you must', "don't give up",
  "don't quit", 'push through', 'suck it up', "you're better than this", 'you broke your streak', 'streak',

  'recharge your batteries', 'optimize', 'data indicates', 'metrics suggest', 'analysis shows',
  'biometrics', 'performance metrics', 'maximize', 'leverage',

  "you've got this", 'you got this', 'proud of you', 'amazing job', "you're amazing", 'fantastic work',
  'phenomenal', 'superstar', 'rockstar', 'way to go', 'great job', 'well done', 'nice work', 'good job',

  'listen to your body', 'trust the process', 'journey', 'self-care', 'treat yourself', 'you deserve',
  'manifest', 'your best self', 'transformation', 'level up', 'glow up',

  'running on fumes', "didn't get the memo", 'green light', 'tank is empty', 'running on empty',
  'burning the candle', 'hit the wall', 'at the end of the day', 'game changer', 'move the needle',

  'looking back', 'i noticed', 'i wanted to', 'reflecting on', "it's been an interesting",
  'keep up the', 'keep it up', 'consistency is key', 'keep going', 'stay strong', 'stay motivated',
  'your body knows', 'your system knows',
  // Claims the facts can't support: ranking, importance, guessing what matters
  'only part that matters', 'only thing that matters', 'all that matters', 'what matters', 'matters most',
  'the only part', 'the only thing', 'most important', 'the key is', 'the secret', 'the real work',
  // Health claims Steady must never make
  'overtrain', 'injur', 'diagnos', 'recover fully', 'inflammation', 'cortisol', 'burnout', 'burn out',
]

export const MAX_LINE_CHARS = 200

export type FactValue = string | number | boolean | null

/** Why a line can't be shown, or null when it can. */
export function voiceProblem(text: string, facts: Record<string, FactValue> = {}, kind?: string): string | null {
  const line = text.trim()
  if (!line) return 'empty'
  if (line.length > MAX_LINE_CHARS) return 'too long'
  if (/[\n\r]/.test(line)) return 'more than one paragraph'
  if (line.includes('!')) return 'exclamation mark'
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(line)) return 'emoji'
  if (/^["'“‘]|["'”’]$/.test(line)) return 'wrapped in quotes'
  if (sentences(line) > 2) return 'more than two sentences'
  const lower = line.toLowerCase()
  for (const phrase of BANNED_PHRASES) {
    if (new RegExp(`(^|[^a-z])${escape(phrase)}`, 'i').test(lower)) return `banned phrase: ${phrase}`
  }
  const stray = strayNumber(line, facts)
  if (stray) return `number not in the facts: ${stray}`
  const unnamed = missingName(line, facts, kind)
  if (unnamed) return `doesn't name ${unnamed}`
  return null
}

/** Signals about one session must name it (or its first lift), so the line points at something real. */
const NAMES_SESSION = new Set(['pre_first', 'pre_comeback', 'pre_last_hard', 'pre_readiness_low', 'pre_short_sleep', 'post_easy_again', 'post_baseline', 'rest_next_tomorrow'])

/** Lines must point at something real: the lift when there is one, else the session for session signals. */
function missingName(line: string, facts: Record<string, FactValue>, kind?: string): string | null {
  const said = compact(line)
  const name = (k: string) => (typeof facts[k] === 'string' && (facts[k] as string).trim() ? (facts[k] as string) : null)
  const has = (n: string | null) => {
    if (!n) return false
    const c = compact(n)
    if (said.includes(c) || (c.endsWith('s') && said.includes(c.slice(0, -1)))) return true

    const head = compact(shortSession(n))
    return head.length >= 3 && head !== c && said.includes(head)
  }
  const lift = name('lift')
  if (lift) return has(lift) ? null : 'the lift'
  if (kind && NAMES_SESSION.has(kind) && name('session')) return has(name('session')) || has(name('firstLift')) ? null : 'the session'
  return null
}

/** A session's everyday name: "Day 2: Legs — Heavy Compounds" goes by "Legs". */
export function shortSession(name: string): string {
  const clean = name.replace(/^day\s*\d+\s*[:—–-]?\s*/i, '')
  return clean.split(/\s[—–-]\s|[:(—–]/)[0].trim() || name.trim()
}

function compact(s: string): string {
  return s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '')
}

function sentences(line: string): number {
  return line.replace(/\d\.\d/g, '0').split(/[.?]+(\s|$)/).filter((s) => s && s.trim()).length
}

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** A number in the line that no fact contains. Small counting words are written out, so digits must be real. */
function strayNumber(line: string, facts: Record<string, FactValue>): string | null {
  const known = new Set<string>()
  for (const v of Object.values(facts)) {
    if (typeof v === 'number') known.add(String(v))
    if (typeof v === 'string') for (const m of v.match(/\d+(\.\d+)?/g) ?? []) known.add(m)
  }
  for (const m of line.match(/\d+(\.\d+)?/g) ?? []) {
    if (!known.has(m) && !known.has(String(Number(m)))) return m
  }
  return null
}
