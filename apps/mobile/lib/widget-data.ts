import type { Plan, Session, WorkoutLog } from './api'
import { displayName } from './session-helpers'
import { dateKey, startOfWeek, weekdayOf, weekdayThisWeek, weekSlots, workoutTime } from './schedule'

/**
 * What the home-screen and lock-screen widgets show, written to the App Group for the widget
 * extension to read (targets/rest-timer/TodayWidget.swift decodes this exact shape).
 * Seven days ahead, so the widget stays right at midnight without the app opening.
 */

export interface WidgetDay {
  date: string
  kind: 'TRAINING' | 'REST' | 'NONE'
  name: string
  minutes: number
  exercises: string[]
  count: number
}

export interface WidgetData {
  v: 1
  updatedAt: string
  mode: 'FIXED' | 'ROTATION'
  planName: string

  weekStart: string
  planned: number
  done: number

  doneDates: string[]
  days: WidgetDay[]

  next: WidgetDay | null
}

const MAX_EXERCISES = 4

function day(date: string, s: Session | null | undefined): WidgetDay {
  if (!s) return { date, kind: 'NONE', name: '', minutes: 0, exercises: [], count: 0 }
  return {
    date,
    kind: s.kind === 'REST' ? 'REST' : 'TRAINING',
    name: s.name,
    minutes: s.estimatedMinutes ?? 0,
    exercises: s.exercises.slice(0, MAX_EXERCISES).map((e) => displayName(e)),
    count: s.exercises.length,
  }
}

export function buildWidgetData(plan: Plan, next: Session | null, workouts: (Pick<WorkoutLog, 'sessionId' | 'completedAt'> & Partial<Pick<WorkoutLog, 'startedAt' | 'timeZone'>>)[], now: Date = new Date()): WidgetData {
  const weekStart = startOfWeek(now, plan.weekStartsOn)
  const fixed = plan.scheduleMode !== 'ROTATION'

  const finished = workouts.map((w) => workoutTime(w)).filter((t): t is number => t !== null && !Number.isNaN(t)).map((t) => new Date(t))

  const thisWeek = fixed ? weekSlots(plan, weekStart, workouts) : []
  const weekAgo = new Date(now)
  weekAgo.setHours(0, 0, 0, 0)
  weekAgo.setDate(weekAgo.getDate() - 6)

  const days: WidgetDay[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(now)
    d.setHours(12, 0, 0, 0)
    d.setDate(d.getDate() + i)

    const slots = fixed ? weekSlots(plan, startOfWeek(d, plan.weekStartsOn), workouts).filter((s) => !s.skip && !s.carriedTo && s.date && dateKey(s.date) === dateKey(d)) : []
    const open = slots.find((s) => s.doneAt === undefined || dateKey(new Date(s.doneAt)) === dateKey(d))
    const rest = fixed ? plan.sessions.find((s) => s.kind === 'REST' && weekdayThisWeek(plan, s, d) === weekdayOf(d)) : undefined

    days.push(slots.length && !open ? day(dateKey(d), null) : day(dateKey(d), open?.session ?? rest))
  }

  return {
    v: 1,
    updatedAt: now.toISOString(),
    mode: plan.scheduleMode === 'ROTATION' ? 'ROTATION' : 'FIXED',
    planName: plan.name,
    weekStart: dateKey(weekStart),
    planned: plan.daysPerWeek,
    done: fixed ? thisWeek.filter((s) => s.doneAt !== undefined && !s.carriedTo).length : finished.filter((d) => d >= weekStart).length,
    doneDates: [...new Set(finished.filter((d) => d >= weekAgo).map(dateKey))],
    days,
    next: next ? day(dateKey(now), next) : null,
  }
}
