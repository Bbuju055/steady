/**
 * Calendar look-ahead, the rules half. Pure functions over event times the phone reads from the
 * person's calendars. Event titles and details are never read into these; only how many waking
 * hours a day has booked. Nothing here leaves the phone.
 */

export interface BusySpan {
  start: Date
  end: Date
}

const DAY_START = 6
const DAY_END = 22
/** A day this full is worth a word the evening before. */
export const BUSY_HOURS = 6
/** A day this empty is open for a moved session. */
export const OPEN_HOURS = 2

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Booked waking hours per local day, with overlapping events counted once. */
export function busyByDay(spans: BusySpan[], days: Date[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const day of days) {
    const from = new Date(day.getFullYear(), day.getMonth(), day.getDate(), DAY_START).getTime()
    const to = new Date(day.getFullYear(), day.getMonth(), day.getDate(), DAY_END).getTime()
    const clipped = spans
      .map((s) => [Math.max(from, s.start.getTime()), Math.min(to, s.end.getTime())] as [number, number])
      .filter(([a, b]) => b > a)
      .sort((a, b) => a[0] - b[0])
    let total = 0
    let cur: [number, number] | null = null
    for (const [a, b] of clipped) {
      if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b)
      else {
        if (cur) total += cur[1] - cur[0]
        cur = [a, b]
      }
    }
    if (cur) total += cur[1] - cur[0]
    out[localDay(day)] = Math.round((total / 3_600_000) * 10) / 10
  }
  return out
}
