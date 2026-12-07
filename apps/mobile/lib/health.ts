import AsyncStorage from '@react-native-async-storage/async-storage'
import Healthkit, {
  HKCategoryTypeIdentifier, HKCategoryValueSleepAnalysis, HKQuantityTypeIdentifier, HKWorkoutActivityType, HKWorkoutTypeIdentifier, UnitOfMass,
} from '@kingstinct/react-native-healthkit'
import { Platform } from 'react-native'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { meanByDay, sleepByDay, type HealthDays } from './week-read/readiness'

/**
 * Apple Health: finished workouts are saved as strength training; body weight, sleep, heart rate
 * variability and resting heart rate are read back. Off until the person connects it. Raw samples
 * stay on the phone: only day-level numbers feed the readiness rules (week-read/readiness.ts).
 */

interface HealthState {
  connected: boolean

  readinessAsked: boolean
  setConnected: (on: boolean) => void
  setReadinessAsked: () => void
}

export const useHealth = create<HealthState>()(
  persist((set) => ({ connected: false, readinessAsked: false, setConnected: (connected) => set({ connected }), setReadinessAsked: () => set({ readinessAsked: true }) }), {
    name: 'steady.health.v1',
    storage: createJSONStorage(() => AsyncStorage),
  }),
)

export async function healthAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false
  return Healthkit.isHealthDataAvailable()
}

/** Shows Apple's permission sheet (once; later calls return without asking). */
export async function connectHealth(): Promise<void> {
  if (!(await healthAvailable())) throw new Error('Apple Health is not available on this device.')
  await Healthkit.requestAuthorization(READ_TYPES, [HKWorkoutTypeIdentifier])
  useHealth.getState().setConnected(true)
  useHealth.getState().setReadinessAsked()
}

const READ_TYPES = [
  HKQuantityTypeIdentifier.bodyMass,
  HKCategoryTypeIdentifier.sleepAnalysis,
  HKQuantityTypeIdentifier.heartRateVariabilitySDNN,
  HKQuantityTypeIdentifier.restingHeartRate,
] as const

/** For people who connected Health before readiness existed: ask once for the new readings. */
export async function askReadinessOnce(): Promise<void> {
  const h = useHealth.getState()
  if (!h.connected || h.readinessAsked || !(await healthAvailable())) return
  h.setReadinessAsked()
  await Healthkit.requestAuthorization(READ_TYPES, [HKWorkoutTypeIdentifier])
}

const ASLEEP = new Set<number>([
  HKCategoryValueSleepAnalysis.asleepUnspecified, HKCategoryValueSleepAnalysis.asleepCore,
  HKCategoryValueSleepAnalysis.asleepDeep, HKCategoryValueSleepAnalysis.asleepREM,
])

/** Sleep, HRV and resting heart rate for the last five weeks, as day-level numbers. Empty when not connected. */
export async function healthDays(): Promise<HealthDays> {
  const empty = { sleepHours: [], hrvMs: [], restingBpm: [] }
  if (!useHealth.getState().connected || !(await healthAvailable())) return empty
  const from = new Date(Date.now() - 36 * 86_400_000)
  const [sleep, hrv, resting] = await Promise.all([
    Healthkit.queryCategorySamples(HKCategoryTypeIdentifier.sleepAnalysis, { from, limit: 0 }).catch(() => []),
    Healthkit.queryQuantitySamples(HKQuantityTypeIdentifier.heartRateVariabilitySDNN, { from, unit: 'ms', limit: 0 }).catch(() => []),
    Healthkit.queryQuantitySamples(HKQuantityTypeIdentifier.restingHeartRate, { from, unit: 'count/min', limit: 0 }).catch(() => []),
  ])
  return {
    sleepHours: sleepByDay(sleep.map((s) => ({ start: new Date(s.startDate), end: new Date(s.endDate), asleep: ASLEEP.has(Number(s.value)) }))),
    hrvMs: meanByDay(hrv.map((s) => ({ date: new Date(s.endDate), value: s.quantity }))),
    restingBpm: meanByDay(resting.map((s) => ({ date: new Date(s.endDate), value: s.quantity }))),
  }
}

/** Saves a finished session to Apple Health as traditional strength training. */
export async function saveWorkoutToHealth(start: Date, end: Date): Promise<void> {
  if (!useHealth.getState().connected || !(await healthAvailable())) return
  if (end.getTime() - start.getTime() < 60_000) return
  await Healthkit.saveWorkoutSample(HKWorkoutActivityType.traditionalStrengthTraining, [], start, { end })
}

/** The most recent body weight in Apple Health, in the person's unit, or null. */
export async function latestBodyWeight(kg: boolean): Promise<{ value: number; date: Date } | null> {
  if (!useHealth.getState().connected || !(await healthAvailable())) return null
  const sample = await Healthkit.getMostRecentQuantitySample(HKQuantityTypeIdentifier.bodyMass, kg ? 'kg' : UnitOfMass.Pounds)
  return sample ? { value: Math.round(sample.quantity * 10) / 10, date: new Date(sample.endDate) } : null
}

/** Body weight readings from the last `days` days, oldest first, in the person's unit. */
export async function bodyWeightTrend(kg: boolean, days = 28): Promise<{ value: number; date: Date }[]> {
  if (!useHealth.getState().connected || !(await healthAvailable())) return []
  const samples = await Healthkit.queryQuantitySamples(HKQuantityTypeIdentifier.bodyMass, {
    from: new Date(Date.now() - days * 86_400_000),
    unit: kg ? 'kg' : UnitOfMass.Pounds,
    ascending: true,
  })
  return samples.map((s) => ({ value: Math.round(s.quantity * 10) / 10, date: new Date(s.endDate) }))
}
