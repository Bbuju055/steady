import {
  WEEKDAYS,
  emptyGuidance,
  type ParsedExercise,
  type ParsedProgram,
  type ParsedSession,
} from './schema'

/**
 * Deterministic parser for structured plans: a weekly schedule, "Day N" sessions with
 * exercise tables (name | sets × reps | rest | notes), and named guidance sections.
 * It needs no network and is the fallback when the Claude parser is unavailable.
 * Anything it can't place goes into guidance.notes so nothing in the source is lost.
 */

const WEEKDAY_RE = new RegExp(`\\b(${WEEKDAYS.join('|')})\\b`, 'i')
const DASH = '[—–-]'

export function weekdayIndex(word: string): number | null {
  const i = WEEKDAYS.findIndex((d) => d.toLowerCase() === word.toLowerCase().slice(0, d.length))
  if (i >= 0) return i
  const short = WEEKDAYS.findIndex((d) => d.slice(0, 3).toLowerCase() === word.toLowerCase().slice(0, 3))
  return short >= 0 ? short : null
}

const EQUIPMENT_WORDS: Record<string, string> = {
  bb: 'barbell',
  barbell: 'barbell',
  db: 'dumbbell',
  dumbbell: 'dumbbell',
  dumbbells: 'dumbbell',
  kb: 'kettlebell',
  kettlebell: 'kettlebell',
  machine: 'machine',
  cable: 'cable',
  band: 'band',
  smith: 'smith machine',
}

export interface Prescription {
  sets: number
  repsMin: number
  repsMax: number
  perSide: boolean
  amrap: boolean
}

export function parsePrescription(raw: string): Prescription | null {
  const text = raw.replace(/\s+/g, ' ').trim()
  const m = text.match(
    /^(\d+)\s*(?:[×x*]|sets? of)\s*(max(?:\s*reps)?|amrap|failure|(\d+)\s*(?:[–—-]|to)?\s*(\d+)?)\s*(?:reps?)?\s*(\/\s*(?:side|leg|arm|each)|each(?:\s*(?:side|leg|arm))?|per\s*(?:side|leg|arm))?/i
  )
  if (!m) return null
  const sets = Number(m[1])
  const amrap = /max|amrap|failure/i.test(m[2])
  const lo = amrap ? 0 : Number(m[3])
  const hi = amrap ? 0 : m[4] ? Number(m[4]) : lo
  return { sets, repsMin: Math.min(lo, hi), repsMax: Math.max(lo, hi), perSide: Boolean(m[5]), amrap }
}

export function parseRestSeconds(raw: string): number | null {
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(?:[–—-]\s*(\d+(?:\.\d+)?))?\s*(s|sec|secs|seconds|m|min|mins|minutes|')\b/i)
  if (!m) return null
  const value = Number(m[2] ?? m[1])
  return /^m|'/i.test(m[3]) ? Math.round(value * 60) : Math.round(value)
}

/** "Pull-Ups or Lat Pulldown" / "Hip Thrust (BB or machine)" / "Cable Fly (low-to-high)". */
export function splitExerciseName(raw: string) {
  let name = raw.trim()
  const equipmentOptions: string[] = []
  const alternatives: string[] = []

  const paren = name.match(/\(([^)]*)\)\s*$/)
  if (paren) {
    const parts = paren[1].split(/\s*(?:\bor\b|\/|,)\s*/i).map((p) => p.trim().toLowerCase())
    if (parts.length > 0 && parts.every((p) => EQUIPMENT_WORDS[p])) {
      if (parts.length > 1) {
        equipmentOptions.push(...parts.map((p) => EQUIPMENT_WORDS[p]))
        name = name.slice(0, paren.index).trim()
      }
    }
  }

  const or = name.split(/\s+or\s+/i)
  if (or.length > 1) {
    name = or[0].trim()
    alternatives.push(...or.slice(1).map((s) => s.trim()))
  }

  return { name, alternatives, equipmentOptions }
}

function cells(line: string): string[] | null {
  const t = line.trim()
  if (!t.startsWith('|')) return null
  return t
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

const GUIDANCE_TITLES: Array<[RegExp, string]> = [
  [/weekly (structure|schedule|split)/i, 'schedule'],
  [/non[- ]?negotiables|daily (targets|habits|basics)|nutrition/i, 'daily'],
  [/supplements?/i, 'supplements'],
  [/warm[- ]?up/i, 'warmup'],
  [/progression/i, 'progression'],
  [/milestones?/i, 'milestones'],
  [/check[- ]?in/i, 'checkin'],
  [/volume summary/i, 'skip'],
  [/rest (&|and) recovery|rest days?/i, 'rest'],
]

function headingOf(line: string): string | null {
  if (line.startsWith('## ')) return line.slice(3).trim()
  if (line.length < 70 && /^(day\s*\d|weekly|daily|supplement|warm|back health|progression|recomp\w*\s+check|check)/i.test(line) && !line.includes('|') && !/[.:]\s/.test(line))
    return line.trim()
  return null
}

function sectionKind(title: string): string {
  if (/^day\s*\d+\s*[–—-]\s*\d+/i.test(title) && /rest/i.test(title)) return 'rest'
  if (/^day\s*\d+/i.test(title)) return 'session'
  for (const [re, kind] of GUIDANCE_TITLES) if (re.test(title)) return kind
  return 'note'
}

export function parsePlanTextWithRules(text: string): ParsedProgram {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const guidance = emptyGuidance()
  const sessions: ParsedSession[] = []
  const restWeekdays = new Set<number>()
  const scheduleByDay = new Map<number, number>()
  let progression: ParsedProgram['progression'] = null
  const milestones: ParsedProgram['milestones'] = []

  let name = 'Imported plan'
  let goal: string | null = null

  const firstIndex = lines.findIndex((l) => headingOf(l))
  const firstHeading = firstIndex >= 0 && sectionKind(headingOf(lines[firstIndex])!) !== 'session' ? firstIndex : -1
  if (firstHeading >= 0) {
    name = headingOf(lines[firstHeading])!
    const next = lines[firstHeading + 1]
    if (next && !headingOf(next) && !next.startsWith('|') && next.length < 120) goal = next.replace(/\s*•\s*/g, ' • ')
  }

  type Block = { title: string; kind: string; body: string[] }
  const blocks: Block[] = []
  for (let i = 0; i < lines.length; i++) {
    const h = headingOf(lines[i])
    if (h) {
      if (i === firstHeading) continue
      blocks.push({ title: h, kind: sectionKind(h), body: [] })
    } else if (blocks.length) {
      if (i === firstHeading + 1 && goal) continue
      blocks[blocks.length - 1].body.push(lines[i])
    }
  }

  for (const block of blocks) {
    switch (block.kind) {
      case 'schedule': {
        for (const line of block.body) {
          const wd = line.match(WEEKDAY_RE)
          if (!wd) continue
          const weekday = weekdayIndex(wd[1])!
          if (/\brest\b/i.test(line) && !/day\s*\d/i.test(line)) restWeekdays.add(weekday)
          const day = line.match(/day\s*(\d+)/i)
          if (day) scheduleByDay.set(Number(day[1]), weekday)
        }
        break
      }
      case 'session':
        sessions.push(parseSessionBlock(block.title, block.body))
        break
      case 'daily':
        for (const line of bullets(block.body)) guidance.dailyTargets.push(splitTarget(line))
        break
      case 'supplements':
        for (const line of bullets(block.body)) {
          const m = line.match(/^([^:]+):\s*(.*)$/)
          if (!m) {
            guidance.supplements.push({ name: line, dose: null, note: null })
            continue
          }
          const [dose, ...rest] = m[2].split(/(?<=\))\.\s+|\.\s+(?=[A-Z])/)
          guidance.supplements.push({
            name: m[1].trim(),
            dose: dose?.replace(/\.$/, '').trim() || null,
            note: rest.join('. ').replace(/\.$/, '').trim() || null,
          })
        }
        break
      case 'warmup': {
        const all = block.body.join(' ')
        guidance.warmup.push(...all.split(/\s*(?:→|->|>|;)\s*/).map((s) => s.trim()).filter(Boolean))
        break
      }
      case 'progression': {
        const rules = block.body.map((l) => l.replace(/^\d+[.)]\s*/, '').replace(/^•\s*/, ''))
        const joined = rules.join(' ')
        const compound = joined.match(/(\d+(?:\.\d+)?)\s*lbs?\s*(?:for|on)\s*compounds?/i)
        const isolation = joined.match(/(\d+(?:\.\d+)?)\s*lbs?\s*(?:for|on)\s*isolations?/i)
        const stall = joined.match(/stalls?\s*(?:for)?\s*(\d+)\+?\s*weeks?/i)
        progression = {
          kind: /top of the rep range|rep range/i.test(joined) ? 'double_progression' : 'custom',
          incrementLbCompound: compound ? Number(compound[1]) : null,
          incrementLbIsolation: isolation ? Number(isolation[1]) : null,
          stallWeeks: stall ? Number(stall[1]) : null,
          rules,
        }
        break
      }
      case 'milestones':
        for (const line of block.body) {
          const m = line.match(/^weeks?\s*(\d+)\s*(?:[–—-]\s*(\d+))?\s*:\s*(.*)$/i)
          if (m) milestones.push({ weekStart: Number(m[1]), weekEnd: Number(m[2] ?? m[1]), text: m[3].trim() })
          else if (milestones.length) milestones[milestones.length - 1].text += ` ${line}`
        }
        break
      case 'checkin': {
        const every = (block.title + ' ' + block.body.join(' ')).match(/every\s*(\d+(?:\s*[–—-]\s*\d+)?)\s*weeks?/i)
        const metrics = bullets(block.body.filter((l) => l.startsWith('•')))
        const rules = block.body.filter((l) => !l.startsWith('•') && !/^every\s*\d/i.test(l))
        guidance.checkIn = { everyWeeks: every ? every[1].replace(/\s/g, '') : null, metrics, rules }
        break
      }
      case 'rest': {
        const text = block.body.join(' ')
        guidance.restDayNote = text || null
        for (const m of `${block.body[0] ?? ''}`.matchAll(new RegExp(WEEKDAY_RE.source, 'gi'))) {
          const wd = weekdayIndex(m[1])
          if (wd !== null) restWeekdays.add(wd)
        }
        break
      }
      case 'skip':
        break
      default:
        if (block.body.length) guidance.notes.push({ title: block.title, text: block.body.join('\n') })
    }
  }

  for (const s of sessions) {
    if (s.weekday === null && s.dayNumber !== null && scheduleByDay.has(s.dayNumber)) {
      s.weekday = scheduleByDay.get(s.dayNumber)!
    }
  }

  return {
    name,
    goal,
    restWeekdays: [...restWeekdays].sort((a, b) => a - b),
    sessions,
    progression,
    milestones,
    guidance,
  }
}

function bullets(lines: string[]) {
  return lines.map((l) => l.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean)
}

function splitTarget(line: string) {
  const m = line.match(/\d[\d,.]*(?:\s*[–—-]\s*\d[\d,.]*)?\s*(?:k\b|g\b|kg\b|lbs?\b|iu\b|hours?\b|h\b|steps\b|calories\b|kcal\b|l\b|ml\b)?/i)
  return { label: line, value: m ? m[0].trim() : '' }
}

function parseSessionBlock(title: string, body: string[]): ParsedSession {
  const day = title.match(new RegExp(`^day\\s*(\\d+)\\s*(?:${DASH}|:)?\\s*(.*)$`, 'i'))
  const dayNumber = day ? Number(day[1]) : null
  const sessionName = (day?.[2] ?? title).replace(new RegExp(`\\s+${DASH}\\s+`, 'g'), ': ').trim() || title

  let weekday: number | null = null
  let subtitle: string | null = null
  let estimatedMinutes: number | null = null
  let note: string | null = null
  const exercises: ParsedExercise[] = []
  let section: string | null = null
  const extraNotes: string[] = []

  for (const line of body) {
    const row = cells(line)
    if (row) {
      const filled = row.filter(Boolean)
      if (filled.length === 0 || row.every((c) => /^:?-+:?$/.test(c) || c === '')) continue
      if (filled.length === 1) {
        section = filled[0].replace(/^###\s*/, '').trim()
        continue
      }
      if (/^exercise$/i.test(row[0])) continue
      const prescriptionIdx = row.findIndex((c) => parsePrescription(c))
      if (prescriptionIdx < 0) continue
      const p = parsePrescription(row[prescriptionIdx])!
      const restCell = row.slice(prescriptionIdx + 1).find((c) => parseRestSeconds(c) !== null && c.length < 20)
      const notesCell = row.slice(prescriptionIdx + 1).filter((c) => c !== restCell && c).join(' ').trim()
      const split = splitExerciseName(row.slice(0, prescriptionIdx).join(' '))
      exercises.push({
        name: split.name,
        section,
        sets: p.sets,
        repsMin: p.repsMin,
        repsMax: p.repsMax,
        perSide: p.perSide,
        amrap: p.amrap,
        restSeconds: restCell ? parseRestSeconds(restCell) : null,
        notes: notesCell || null,
        alternatives: split.alternatives,
        equipmentOptions: split.equipmentOptions,
        sourceText: line,
      })
      continue
    }

    const sn = line.match(/^session notes?:\s*(.*)$/i)
    if (sn) {
      note = sn[1].trim()
      continue
    }

    if (exercises.length === 0 && WEEKDAY_RE.test(line) && line.includes('•')) {
      const parts = line.split('•').map((p) => p.trim())
      const wd = parts[0].match(WEEKDAY_RE)
      if (wd) weekday = weekdayIndex(wd[1])
      const minutes = line.match(/~?\s*(\d+)\s*(?:[–—-]\s*(\d+))?\s*min/i)
      if (minutes) estimatedMinutes = Math.round((Number(minutes[1]) + Number(minutes[2] ?? minutes[1])) / 2)
      subtitle = parts.filter((p) => !WEEKDAY_RE.test(p) && !/\bmin\b/i.test(p)).join(' • ') || null
      continue
    }

    extraNotes.push(line)
  }

  if (extraNotes.length) note = [note, ...extraNotes].filter(Boolean).join('\n')

  return {
    name: sessionName,
    dayNumber,
    weekday,
    subtitle,
    estimatedMinutes,
    note,
    exercises,
    supersets: note ? findSupersets(note) : [],
    swaps: note ? findSwaps(note) : [],
  }
}

export function findSupersets(note: string): string[][] {
  const out: string[][] = []
  for (const m of note.matchAll(/superset\s+(.+?)(?=\s+(?:to|if|for|when)\s|[.;]|$)/gi)) {
    for (const group of m[1].split(/\s*,\s*|\s+and\s+/i)) {
      const names = group.split(/\s*(?:\+|&|\bwith\b)\s*/i).map((s) => s.trim()).filter(Boolean)
      if (names.length > 1) out.push(names)
    }
  }
  return out
}

export function findSwaps(note: string) {
  const out: Array<{ from: string; to: string; when: string | null }> = []
  for (const m of note.matchAll(/swap\s+(.+?)\s+(?:for|with|to)\s+(.+?)(?:\s+(?:if|when)\s+(.+?))?(?:[.;]|$)/gi)) {
    out.push({ from: m[1].trim(), to: m[2].trim(), when: m[3]?.trim() ?? null })
  }
  return out
}
