import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

/** What the watch asks the phone to do. */
export type WatchAction =
  | { action: 'start'; sessionId: string }
  | { action: 'logSet'; weight: number; reps: number }
  | { action: 'skipRest' }

interface WatchLinkNative {
  update(json: string): void
  isAvailable(): boolean
  addListener(event: 'onAction', listener: (payload: Record<string, unknown>) => void): { remove(): void }
}

// Missing on web, Android and builds made before the module existed; the phone works the same without it.
const native = Platform.OS === 'ios' ? requireOptionalNativeModule<WatchLinkNative>('WatchLink') : null

/** Sends the latest state to the watch (kept for when the watch app opens). */
export function updateWatch(json: string) {
  native?.update(json)
}

function read(payload: Record<string, unknown>): WatchAction | null {
  switch (payload.action) {
    case 'start':
      return typeof payload.sessionId === 'string' ? { action: 'start', sessionId: payload.sessionId } : null
    case 'logSet':
      return typeof payload.weight === 'number' && typeof payload.reps === 'number' && payload.weight >= 0 && payload.reps >= 0
        ? { action: 'logSet', weight: payload.weight, reps: Math.round(payload.reps) }
        : null
    case 'skipRest':
      return { action: 'skipRest' }
    default:
      return null
  }
}

/** Calls `handler` for each well-formed action from the watch. Returns the unsubscribe. */
export function onWatchAction(handler: (action: WatchAction) => void): () => void {
  if (!native) return () => {}
  const sub = native.addListener('onAction', (payload) => {
    const action = read(payload)
    if (action) handler(action)
    else console.warn('Ignored a malformed message from the watch.', payload)
  })
  return () => sub.remove()
}
