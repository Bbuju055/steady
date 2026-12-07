/**
 * "Today" belongs to the person, not the server. The app sends its IANA time zone in the
 * X-Timezone header; the schedule code reads dates with local getters (getDay, setHours), so
 * every instant it compares is first turned into the person's wall clock, expressed as a Date
 * in the server's own zone. Comparisons between such dates are then comparisons of wall time.
 */

/** The time zone from a request header, or null when it's missing or not a real zone. */
export function readTimeZone(header: string | undefined | null): string | null {
  if (!header) return null
  const zone = header.trim()
  if (!zone || zone.length > 64) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch (error) {
    if (error instanceof RangeError) return null
    throw error
  }
}

/** The wall-clock time in a zone at an instant, as a Date whose local fields show it. */
export { wallClock } from './schedule'
