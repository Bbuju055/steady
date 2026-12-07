import { memo, useState } from 'react'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import Animated, { FadeIn, SlideInDown } from 'react-native-reanimated'
import ReorderableList, { reorderItems, useIsActive, useReorderableDrag, type ReorderableListReorderEvent } from 'react-native-reorderable-list'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { Button, Press, T, tap } from './ui'

export interface ReorderItem {
  id: string
  label: string
  sub?: string
}

/**
 * Drag rows into a new order: hold a row, then move it. The new order is saved once, when
 * you tap Done; closing any other way keeps the old order.
 */
export function ReorderSheet({ open, title, items, onClose, onSave }: { open: boolean; title: string; items: ReorderItem[]; onClose: () => void; onSave: (orderedIds: string[]) => void }) {
  const insets = useSafeAreaInsets()
  const [data, setData] = useState(items)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setData(items)
  }
  const changed = data.some((d, i) => d.id !== items[i]?.id)

  const handleReorder = ({ from, to }: ReorderableListReorderEvent) => {
    tap('light')
    setData((value) => reorderItems(value, from, to))
  }

  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {open ? (
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Animated.View entering={FadeIn.duration(180)} style={StyleSheet.absoluteFill}>
            <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: color.overlay }]} onPress={onClose} accessibilityLabel="Close" />
          </Animated.View>
          <Animated.View entering={SlideInDown.springify().damping(22).stiffness(220)} style={[styles.sheet, { paddingBottom: insets.bottom + space.lg, maxHeight: '88%' }]}>
            <View style={styles.grabber} />
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <T v="heading">{title}</T>
                <T v="small" style={{ marginTop: 2 }}>Hold a row, then drag it.</T>
              </View>
              <Press onPress={onClose} accessibilityLabel="Close" style={styles.close}><Icon name="close" size={18} tint={color.muted} /></Press>
            </View>
            <ReorderableList
              data={data}
              onReorder={handleReorder}
              keyExtractor={(item) => item.id}
              renderItem={({ item, index }) => <Row item={item} index={index} />}
              shouldUpdateActiveItem
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ gap: 6, paddingBottom: space.md }}
            />
            <Button label={changed ? 'Save order' : 'Done'} onPress={() => { if (changed) onSave(data.map((d) => d.id)); onClose() }} />
          </Animated.View>
        </View>
      ) : null}
    </Modal>
  )
}

const Row = memo(function Row({ item, index }: { item: ReorderItem; index: number }) {
  const drag = useReorderableDrag()
  const active = useIsActive()
  return (
    <Pressable
      onLongPress={() => {
        tap('medium')
        drag()
      }}
      delayLongPress={180}
      accessibilityLabel={`${item.label}, position ${index + 1}. Hold to drag.`}
      style={[styles.row, active && styles.rowActive]}
    >
      <T v="numberSmall" style={{ color: color.faint, width: 24 }}>{String(index + 1).padStart(2, '0')}</T>
      <View style={{ flex: 1 }}>
        <T v="bodyStrong" numberOfLines={1}>{item.label}</T>
        {item.sub ? <T v="small" numberOfLines={1}>{item.sub}</T> : null}
      </View>
      <View style={styles.handle}>
        {[0, 1, 2].map((i) => <View key={i} style={styles.handleLine} />)}
      </View>
    </Pressable>
  )
})

const styles = StyleSheet.create({
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: space.xl, borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: color.lineStrong, marginTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.lg },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.sm, backgroundColor: color.raised, borderWidth: 1, borderColor: 'transparent' },
  rowActive: { borderColor: '#FF5B2488', backgroundColor: '#22160F', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  handle: { gap: 3, paddingHorizontal: 4 },
  handleLine: { width: 16, height: 2, borderRadius: 1, backgroundColor: color.faint },
})
