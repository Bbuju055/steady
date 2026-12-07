import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated'
import { color, motion, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { Press, T } from './ui'
import { useHoldRepeat } from './useHoldRepeat'

/** Big thumb-sized − value + control. The number pops when it changes. */
export function Stepper({ label, value, unit, step, min = 0, onChange, format, empty, emptyStart }: {
  label: string
  value: number
  unit?: string
  step: number
  min?: number
  onChange: (v: number) => void
  format?: (v: number) => string

  empty?: boolean
  emptyStart?: number
}) {
  const pop = useSharedValue(1)
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }))
  const change = (v: number) => {
    if (empty) v = v > value ? (emptyStart ?? value + step) : min
    pop.value = withSequence(withTiming(1.08, { duration: 70 }), withSpring(1, motion.snappy))
    onChange(Math.max(min, Math.round(v * 100) / 100))
  }
  const holdLess = useHoldRepeat(() => change(value - step))
  const holdMore = useHoldRepeat(() => change(value + step))
  return (
    <View style={[styles.wrap, empty && { borderColor: color.amber, borderWidth: 1 }]}>
      <T v="eyebrow">{label}</T>
      <View style={styles.row}>
        <Press accessibilityLabel={`Less ${label}. Hold to keep going.`} onPress={() => change(value - step)} {...holdLess} style={styles.btn}><Icon name="minus" size={22} /></Press>
        <Animated.View style={[{ flex: 1, alignItems: 'center' }, style]}>
          <T v="number" numberOfLines={1} adjustsFontSizeToFit style={empty ? { color: color.amber } : undefined}>{empty ? '—' : format ? format(value) : value}</T>
          {unit ? <T v="small" style={[{ marginTop: -4 }, empty && { color: color.amber }]}>{unit}</T> : null}
        </Animated.View>
        <Press accessibilityLabel={`More ${label}. Hold to keep going.`} onPress={() => change(value + step)} {...holdMore} style={styles.btn}><Icon name="plus" size={22} /></Press>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: color.surface, borderRadius: radius.lg, padding: space.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: space.sm },
  btn: { width: 60, height: 60, borderRadius: radius.pill, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
})
