import type { CoachMessage } from './coach'

/**
 * The conversation as the coach reads it. A card's outcome lives only in the app (Apply or Not
 * now), so each reply that carried one gets a short bracketed note saying what the person did.
 * Without it the coach can't tell a change it proposed from a change that was applied.
 */
export function coachTurns(messages: CoachMessage[], max = 30): { role: 'user' | 'assistant'; content: string }[] {
  const turns = messages.map((m) => ({ role: m.role, content: m.role === 'assistant' ? m.content + outcomeNote(m) : m.content })).slice(-max)
  while (turns.length && turns[0].role !== 'user') turns.shift()
  return turns
}

function outcomeNote(m: CoachMessage): string {
  const cards = [m.proposal ? `plan change: ${m.proposal.summary}` : null, m.watch ? `watched lifts: ${m.watch.summary}` : null].filter(Boolean)
  if (!cards.length) return ''
  const outcome = m.status === 'applied' ? 'The person tapped Apply; it is done.' : m.status === 'declined' ? 'The person tapped Not now; nothing changed.' : 'The person has not answered it; nothing changed yet.'
  return `\n\n[App note, proposed ${cards.join('; ')}. ${outcome}]`
}
