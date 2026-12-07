import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'

/**
 * Test builds only (EXPO_PUBLIC_TEST_TOOLS=1, the simulator profile): a switch in You that
 * makes every request fail as if the phone had no signal, so offline paths can be tried in a
 * simulator that can't turn on airplane mode. It survives a relaunch, for cold starts offline.
 * Store builds never show it and never read it.
 */
export const TEST_TOOLS = process.env.EXPO_PUBLIC_TEST_TOOLS === '1'
const KEY = 'steady.test.offline'

export const useTestOffline = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: false,
  set: (on) => {
    set({ on })
    void (on ? AsyncStorage.setItem(KEY, '1') : AsyncStorage.removeItem(KEY)).catch(() => undefined)
  },
}))

if (TEST_TOOLS) {
  void AsyncStorage.getItem(KEY)
    .then((v) => v === '1' && useTestOffline.setState({ on: true }))
    .catch(() => undefined)
}

export const testOffline = () => TEST_TOOLS && useTestOffline.getState().on
