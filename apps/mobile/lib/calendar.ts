import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQuery } from '@tanstack/react-query'
import * as Calendar from 'expo-calendar'
import * as WebBrowser from 'expo-web-browser'
import { Platform } from 'react-native'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { api, type CalendarProvider } from './api'
import { DEMO } from './demo'
import { dateKey } from './schedule'
import { busyByDay, type BusySpan } from './week-read/lookahead'

/**
 * Calendar look-ahead: how full the coming days are, so the line can say when a training day is
 * packed. Two sources, both off until the person turns them on: the calendars on this phone (read
 * here, event times only), and Google or Outlook connected directly (the server asks them for
 * busy times only and stores none). Titles, places and people are never read from either.
 */

interface CalendarState {
  connected: boolean
  setConnected: (on: boolean) => void
}

/** The calendars on this phone. */
export const useCalendarAccess = create<CalendarState>()(
  persist((set) => ({ connected: false, setConnected: (connected) => set({ connected }) }), {
    name: 'steady.calendar.v1',
    storage: createJSONStorage(() => AsyncStorage),
  }),
)

export async function connectCalendar(): Promise<void> {
  if (Platform.OS !== 'ios') throw new Error('Calendar look-ahead is on iPhone only for now.')
  const { granted } = await Calendar.requestCalendarPermissionsAsync()
  if (!granted) throw new Error('Steady needs calendar access for this. You can allow it in Settings › Steady.')
  useCalendarAccess.getState().setConnected(true)
}

export const CALENDAR_NAMES: Record<CalendarProvider, string> = { google: 'Google Calendar', microsoft: 'Outlook' }

export const calendarsKey = ['calendars'] as const

/** Google and Outlook: which can be connected here, and which are. */
export function useCalendars() {
  return useQuery({ queryKey: calendarsKey, queryFn: () => api.calendars(), enabled: !DEMO, staleTime: 5 * 60_000 })
}

/**
 * Opens Google's or Microsoft's sign-in in a secure sheet. Resolves true when the calendar was
 * connected, false when the person closed the sheet or said no.
 */
export async function connectService(provider: CalendarProvider): Promise<boolean> {
  const { url, returnUrl } = await api.connectCalendar(provider)
  const result = await WebBrowser.openAuthSessionAsync(url, returnUrl)
  if (result.type !== 'success') return false
  const status = new URL(result.url).searchParams.get('status')
  if (status === 'connected') return true
  if (status === 'cancelled') return false
  if (status === 'expired') throw new Error('That took a while, so the sign-in expired. Try again.')
  throw new Error(`${CALENDAR_NAMES[provider]} didn’t connect. Try again in a moment.`)
}

async function phoneSpans(from: Date, to: Date): Promise<BusySpan[]> {
  if (Platform.OS !== 'ios' || !useCalendarAccess.getState().connected) return []
  const { granted } = await Calendar.getCalendarPermissionsAsync()
  if (!granted) return []
  const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)
  const events = await Calendar.getEventsAsync(calendars.map((c) => c.id), from, to)
  return events
    .filter((e) => !e.allDay && e.availability !== Calendar.Availability.FREE)
    .map((e) => ({ start: new Date(e.startDate), end: new Date(e.endDate) }))
}

async function serviceSpans(from: Date, to: Date): Promise<BusySpan[]> {
  const { spans } = await api.calendarBusy(from.toISOString(), to.toISOString())
  return spans.map((s) => ({ start: new Date(s.start), end: new Date(s.end) }))
}

/**
 * Booked waking hours for today and the next seven days, keyed by local day. Every source goes
 * into one list and overlapping time counts once, so a meeting that is on the phone and in
 * Google is one hour, not two. A source that fails is left out rather than blanking the week.
 */
export async function busyDays(now = new Date(), opts: { services?: boolean } = {}): Promise<Record<string, number>> {
  const days = Array.from({ length: 8 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i))
  const from = days[0]
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 8)
  const [phone, services] = await Promise.all([
    phoneSpans(from, to).catch(() => [] as BusySpan[]),
    opts.services ? serviceSpans(from, to).catch(() => [] as BusySpan[]) : Promise.resolve([] as BusySpan[]),
  ])
  return busyByDay([...phone, ...services], days)
}

export function useBusyDays() {
  const phone = useCalendarAccess((c) => c.connected) && Platform.OS === 'ios'
  const services = (useCalendars().data?.connections ?? []).filter((c) => !c.needsReconnect).map((c) => c.provider)
  return useQuery({
    queryKey: ['busy-days', dateKey(new Date()), phone, services.join(',')],
    queryFn: () => busyDays(new Date(), { services: services.length > 0 }),
    enabled: (phone || services.length > 0) && !DEMO,
    staleTime: 30 * 60_000,
    retry: false,
  })
}
