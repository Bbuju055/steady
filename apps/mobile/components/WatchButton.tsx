import { View } from 'react-native'
import { MAX_WATCHED, type WatchedLift } from '../lib/api'
import { useWatched, useWatchLift } from '../lib/queries'
import { color, font, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { Press, T, tap } from './ui'

/**
 * Watch or stop watching a lift. Watched lifts lead the Today line on their days, sit at the top
 * of Your lifts, and get their own lines in the weekly letter. Three at most.
 */
export function WatchButton({ lift, label, onError }: { lift: WatchedLift; label?: string; onError?: (message: string | null) => void }) {
  const watched = useWatched()
  const watch = useWatchLift()
  const on = watched.some((w) => w.exerciseId === lift.exerciseId)
  const full = !on && watched.length >= MAX_WATCHED
  const text = label ?? (on ? 'Watching' : 'Watch')
  return (
    <View style={{ alignItems: 'flex-start' }}>
      <Press
        onPress={() => {
          tap(on ? 'light' : 'success')
          onError?.(null)
          watch.mutate({ lift, watch: !on }, { onError: (e) => onError?.((e as Error).message) })
        }}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={on ? `Stop watching ${lift.name}` : `Watch ${lift.name}`}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, height: 34, borderRadius: radius.pill,
          backgroundColor: on ? color.emberSoft : color.surface, borderWidth: 1, borderColor: on ? color.ember : color.line,
          opacity: full ? 0.5 : 1,
        }}
      >
        <Icon name={on ? 'check' : 'eye'} size={15} tint={on ? color.ember : color.chalk} strokeWidth={2} />
        <T v="small" style={{ color: on ? color.ember : color.chalk, fontFamily: font.semibold }} numberOfLines={1}>{text}</T>
      </Press>
      {!onError && watch.error ? <T v="small" style={{ color: color.danger, marginTop: 4 }}>{(watch.error as Error).message}</T> : null}
    </View>
  )
}
