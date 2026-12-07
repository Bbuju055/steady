import { memo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { NestedReorderableList, useIsActive, useReorderableDrag, type ReorderableListReorderEvent } from 'react-native-reorderable-list'
import type { SessionExercise } from '../lib/api'
import { displayName } from '../lib/session-helpers'
import { color, radius, space } from '../lib/theme'
import { formatReps, formatRest, Press, T, tap } from './ui'

/**
 * A session's exercises in Edit mode, as on iOS: the minus reveals Remove, the handle drags
 * the row, and tapping the row opens its sets, reps and rest. Must sit inside a
 * `<Screen reorderable>` so dragging and page scrolling work together.
 */
export function EditExerciseList({ items, onReorder, onOpen, onRemove }: { items: SessionExercise[]; onReorder: (from: number, to: number) => void; onOpen: (id: string) => void; onRemove: (id: string) => void }) {
  const [confirming, setConfirming] = useState<string | null>(null)
  const handleReorder = ({ from, to }: ReorderableListReorderEvent) => {
    tap('light')
    onReorder(from, to)
  }
  return (
    <NestedReorderableList
      data={items}
      onReorder={handleReorder}
      keyExtractor={(item) => item.id}
      renderItem={({ item, index }) => (
        <Row item={item} index={index} confirming={confirming === item.id} onAskRemove={() => setConfirming(confirming === item.id ? null : item.id)} onRemove={() => { setConfirming(null); onRemove(item.id) }} onOpen={() => onOpen(item.id)} />
      )}
      extraData={confirming}
      shouldUpdateActiveItem
      scrollEnabled={false}
      contentContainerStyle={{ gap: space.sm }}
    />
  )
}

const Row = memo(function Row({ item, index, confirming, onAskRemove, onRemove, onOpen }: { item: SessionExercise; index: number; confirming: boolean; onAskRemove: () => void; onRemove: () => void; onOpen: () => void }) {
  const drag = useReorderableDrag()
  const active = useIsActive()
  const rest = formatRest(item.restSeconds)
  const name = displayName(item)
  return (
    <View style={[styles.row, active && styles.rowActive]}>
      <Press onPress={onAskRemove} accessibilityLabel={confirming ? `Keep ${name}` : `Remove ${name}`} style={styles.minus}>
        <View style={[styles.minusDot, confirming && { transform: [{ rotate: '90deg' }] }]}><View style={styles.minusBar} /></View>
      </Press>
      <Press onPress={onOpen} haptic="light" accessibilityLabel={`${name}, ${item.sets} sets of ${formatReps(item)}. Tap to change.`} style={{ flex: 1, paddingVertical: space.lg }}>
        <T v="bodyStrong" numberOfLines={1}>{name}</T>
        <T v="small" style={{ marginTop: 2 }}>
          {item.sets} × {formatReps(item)}
          {rest ? ` · ${rest}` : ''}
        </T>
      </Press>
      {confirming ? (
        <Animated.View entering={FadeIn.duration(140)}>
          <Press onPress={onRemove} haptic="medium" accessibilityLabel={`Confirm removing ${name}`} style={styles.remove}>
            <T v="bodyStrong" style={{ color: '#fff', fontSize: 14 }}>Remove</T>
          </Press>
        </Animated.View>
      ) : (
        <Press haptic={null} onPressIn={() => { tap('medium'); drag() }} accessibilityLabel={`Move ${name}, position ${index + 1}`} style={styles.handle}>
          {[0, 1, 2].map((i) => <View key={i} style={styles.handleLine} />)}
        </Press>
      )}
    </View>
  )
})

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.md, paddingRight: space.sm, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  rowActive: { borderColor: '#FF5B2488', backgroundColor: '#22160F', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  minus: { padding: space.xs },
  minusDot: { width: 22, height: 22, borderRadius: 11, backgroundColor: color.danger, alignItems: 'center', justifyContent: 'center' },
  minusBar: { width: 10, height: 2, borderRadius: 1, backgroundColor: '#fff' },
  remove: { backgroundColor: color.danger, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  handle: { gap: 3, paddingHorizontal: space.md, paddingVertical: space.lg },
  handleLine: { width: 18, height: 2, borderRadius: 1, backgroundColor: color.faint },
})
