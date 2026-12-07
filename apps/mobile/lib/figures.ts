import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { FigureSpec } from '../components/figure3d/rig'
import { FIGURE_SPECS } from '../components/figure3d/specs'
import { api } from './api'

/**
 * The 3D figures, from the server. Reviewed figures live in the database, so new ones
 * (like exercises Claude added and a library reviewer approved) appear without an app update.
 * The copies bundled in the app are the offline fallback until the first fetch.
 */
interface FiguresState {
  version: number
  specs: Record<string, FigureSpec>
  refresh: () => Promise<void>
}

export const useFigures = create<FiguresState>()(
  persist(
    (set, get) => ({
      version: 0,
      specs: {},
      refresh: async () => {
        try {
          const live = await api.libraryFigures()
          if (live.version !== get().version) set({ version: live.version, specs: live.specs })
        } catch {
          // Offline or signed out: keep what we have.
        }
      },
    }),
    {
      name: 'steady.figures.v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ version: s.version, specs: s.specs }),
    }
  )
)

/** The reviewed figure for an exercise, from the server when we have it, else the bundled one. */
export function figureFor(slug: string | null | undefined, specs = useFigures.getState().specs): FigureSpec | null {
  if (!slug) return null
  return specs[slug] ?? FIGURE_SPECS[slug] ?? null
}
