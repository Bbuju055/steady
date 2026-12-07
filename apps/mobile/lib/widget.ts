import { ExtensionStorage } from '@bacons/apple-targets'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import { useToolContext } from './queries'
import { buildWidgetData } from './widget-data'

/** Shared with the widget extension (app.json and targets/rest-timer/expo-target.config.js). */
export const APP_GROUP = 'group.com.example.steady'
const KEY = 'steady.widget'

const storage = Platform.OS === 'ios' ? new ExtensionStorage(APP_GROUP) : null

/** Keeps the home-screen and lock-screen widgets in step with the plan and this week's workouts. */
export function useWidgetSync() {
  const { data } = useToolContext()
  useEffect(() => {
    if (!storage || !data) return
    const plan = data.activePlan
    storage.set(KEY, plan ? JSON.stringify(buildWidgetData(plan, data.nextSession, data.recentWorkouts)) : undefined)
    ExtensionStorage.reloadWidget()
  }, [data])
}

/** Signing out: the widgets go back to "Open Steady". */
export function clearWidget() {
  if (!storage) return
  storage.set(KEY, undefined)
  ExtensionStorage.reloadWidget()
}
