// Shared by the API parser and the `parse-plan` Supabase Edge Function.
// Keep this file dependency-free: scripts/sync-edge-function.ts copies it verbatim.

export const PARSE_MODEL = 'claude-opus-5-5'

/** An import read from photos stores this, plus a hash of the photos, in place of its text. */
export const PHOTOS_PREFIX = 'photos:'

export const PARSE_SYSTEM_PROMPT = `You convert a written workout program into structured data for a gym app.

The person will train from what you produce, so fidelity matters more than tidiness:
- Keep every exercise row, in order, with its section label. Never invent, drop, merge or reorder exercises.
- Copy names, notes and rules as written. Do not paraphrase coaching notes.
- "8–10 / side", "/ leg", "each" mean perSide. "max reps", "AMRAP" mean amrap with repsMin and repsMax 0. A fixed number like "15" means repsMin = repsMax = 15.
- "X or Y" in a name: X is the name, Y goes in alternatives. Equipment choices in parentheses like "(BB or DB)" go in equipmentOptions and are removed from the name. Descriptive parentheses like "(low-to-high)" stay in the name.
- Weekdays are 0 = Monday through 6 = Sunday. Use the weekly schedule to set each session's weekday and to list rest days.
- Suggested supersets and conditional swaps usually live in session notes; extract them, and keep the note too.
- Put non-lifting guidance (steps, nutrition, sleep, supplements, warm-up, check-ins, health notes) in guidance. Supplement brands are the author's notes; keep them in the note field.
- Progression rules and week-by-week milestones go in progression and milestones.
- If something does not fit any field, add it to guidance.notes rather than dropping it.
- When the source does not say something, leave it empty: "" for text, -1 for numbers, null for a whole missing progression or check-in. Do not guess.`

/**
 * The JSON shape is given in the prompt rather than enforced as a constrained output format:
 * the program schema is too large for the API's grammar compiler. The reply is validated
 * against the same schema afterwards instead.
 */
export function buildParseSystemPrompt(schemaJson: string) {
  return `${PARSE_SYSTEM_PROMPT}

Reply with one JSON object and nothing else: no prose, no code fences. It must match this JSON schema exactly, with every listed property present:
${schemaJson}`
}

/** The JSON object in a reply, tolerating stray code fences or text around it. Null if there is none. */
export function extractJsonObject(reply: string): unknown {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(reply.slice(start, end + 1))
  } catch {
    return null
  }
}

export function buildParseUserMessage(planText: string) {
  return `Here is the program. Convert it.\n\n<program>\n${planText}\n</program>`
}

/**
 * For a plan sent as photos (a printout, a whiteboard, handwriting). The photos come first,
 * in page order, then this text.
 */
export function buildParsePhotoInstructions(count: number) {
  const pages = count === 1 ? 'This photo shows' : `These ${count} photos show, in order,`
  return `${pages} the program. Read every part of it, including tables, handwriting and margin notes, then convert it.
- Treat the photos as one document. A table that continues onto the next photo is one table.
- In each exercise's sourceText, copy the row as you read it.
- Ignore anything in the photos that is not part of the program (a desk, a hand, other papers).
- If part of the program can't be read (blurred, cut off, covered), don't guess: leave those values empty and add a guidance note saying what couldn't be read and on which photo.`
}
