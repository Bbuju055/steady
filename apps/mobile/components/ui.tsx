import * as Haptics from 'expo-haptics'
import { LinearGradient } from 'expo-linear-gradient'
import type { ReactNode, Ref } from 'react'
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, FadeInDown } from 'react-native-reanimated'
import { ScrollViewContainer } from 'react-native-reorderable-list'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTestOffline } from '../lib/test-offline'
import { color, motion, radius, space, type } from '../lib/theme'

type Variant = keyof typeof type

export function T({ v = 'body', style, ...rest }: TextProps & { v?: Variant }) {
  return <Text {...rest} style={[type[v] as TextStyle, style]} />
}

export function tap(kind: 'light' | 'medium' | 'heavy' | 'success' = 'light') {
  if (Platform.OS === 'web') return
  if (kind === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
  else Haptics.impactAsync(kind === 'heavy' ? Haptics.ImpactFeedbackStyle.Heavy : kind === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {})
}

const APressable = Animated.createAnimatedComponent(Pressable)

/** Pressable that sinks slightly under the finger. */
export function Press({ style, children, haptic = 'light', onPressIn, onPressOut, onPress, ...rest }: PressableProps & { style?: StyleProp<ViewStyle>; haptic?: 'light' | 'medium' | 'heavy' | 'success' | null; children?: ReactNode }) {
  const s = useSharedValue(1)
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }))
  return (
    <APressable
      {...rest}
      onPressIn={(e) => {
        s.value = withSpring(0.965, motion.snappy)
        onPressIn?.(e)
      }}
      onPressOut={(e) => {
        s.value = withSpring(1, motion.spring)
        onPressOut?.(e)
      }}
      onPress={(e) => {
        if (haptic) tap(haptic)
        onPress?.(e)
      }}
      style={[style, anim]}
    >
      {children}
    </APressable>
  )
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  loading,
  disabled,
  icon,
  style,
}: {
  label: string
  onPress?: () => void
  kind?: 'primary' | 'secondary' | 'ghost'
  loading?: boolean
  disabled?: boolean
  icon?: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const primary = kind === 'primary'
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={onPress}
      haptic={primary ? 'medium' : 'light'}
      style={[styles.button, kind === 'secondary' && styles.buttonSecondary, kind === 'ghost' && styles.buttonGhost, (disabled || loading) && { opacity: 0.45 }, style]}
    >
      {primary ? (
        <LinearGradient colors={['#FF7A45', color.ember, color.emberDeep]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      ) : null}
      {loading ? (
        <ActivityIndicator color={primary ? '#140600' : color.chalk} />
      ) : (
        <View style={styles.buttonRow}>
          {icon}
          <T v="bodyStrong" style={{ color: primary ? '#140600' : color.chalk, fontSize: 16 }}>
            {label}
          </T>
        </View>
      )}
    </Press>
  )
}

export function Card({ children, style, glow }: { children: ReactNode; style?: StyleProp<ViewStyle>; glow?: boolean }) {
  return <View style={[styles.card, glow && styles.cardGlow, style]}>{children}</View>
}

export function Chip({ label, tone = 'neutral', style }: { label: string; tone?: 'neutral' | 'ember' | 'sage' | 'amber'; style?: StyleProp<ViewStyle> }) {
  const bg = { neutral: color.raised, ember: color.emberSoft, sage: color.sageSoft, amber: color.amberSoft }[tone]
  const fg = { neutral: color.muted, ember: color.ember, sage: color.sage, amber: color.amber }[tone]
  return (
    <View style={[styles.chip, { backgroundColor: bg }, style]}>
      <T v="small" style={{ color: fg, fontSize: 12 }}>
        {label}
      </T>
    </View>
  )
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: color.line }, style]} />
}

const BAR_HEIGHT = 60

/**
 * Scrollable page with safe-area padding and a staggered entrance. `bar` (usually a TopBar)
 * stays pinned at the top while the page scrolls, so back is always one tap away.
 * Dragging the page closes the keyboard.
 */
/** A page. `reorderable` lets a NestedReorderableList inside it drag rows while the page scrolls. */
export function Screen({ children, scroll = true, padded = true, bottomInset = 120, style, bar, reorderable, keyboard, scrollRef, onScrollY }: { children: ReactNode; scroll?: boolean; padded?: boolean; bottomInset?: number; style?: StyleProp<ViewStyle>; bar?: ReactNode; reorderable?: boolean; keyboard?: boolean; scrollRef?: Ref<ScrollView>; onScrollY?: (y: number) => void }) {
  const insets = useSafeAreaInsets()
  const top = insets.top + space.lg + (bar ? BAR_HEIGHT : 0)
  const content = [{ paddingTop: top, paddingBottom: insets.bottom + bottomInset, paddingHorizontal: padded ? space.xl : 0 }, style]
  const pinned = bar ? (
    <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>{bar}</View>
  ) : null
  if (!scroll) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg }}>
        <View style={[{ flex: 1 }, content]}>{children}</View>
        {pinned}
      </View>
    )
  }
  const Scroller = reorderable ? ScrollViewContainer : ScrollView
  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <Scroller ref={reorderable ? undefined : scrollRef} style={{ flex: 1 }} contentContainerStyle={content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={keyboard} scrollEventThrottle={onScrollY ? 16 : undefined} onScroll={onScrollY ? (e) => onScrollY(e.nativeEvent.contentOffset.y) : undefined}>
        {children}
      </Scroller>
      {pinned}
    </View>
  )
}

/** Fades content up into place; `i` staggers siblings. */
export function Rise({ i = 0, children, style }: { i?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Animated.View entering={FadeInDown.delay(60 + i * 70).springify().damping(18).stiffness(160)} style={style}>
      {children}
    </Animated.View>
  )
}

export function Spinner() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: color.bg }}>
      <ActivityIndicator color={color.ember} />
    </View>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={{ padding: space.xl, gap: space.md, alignItems: 'flex-start' }}>
      <T v="heading">That didn't load</T>
      <T v="body" style={{ color: color.muted }}>
        {message}
      </T>
      {onRetry ? <Button label="Try again" kind="secondary" onPress={onRetry} /> : null}
      <TestOfflineEscape onRetry={onRetry} />
    </View>
  )
}

/** Test builds: with "Act offline" on, a screen that can't load offers to turn it off right here. */
function TestOfflineEscape({ onRetry }: { onRetry?: () => void }) {
  const on = useTestOffline((s) => s.on)
  const set = useTestOffline((s) => s.set)
  if (!on) return null
  return (
    <Button
      label="Stop acting offline"
      kind="secondary"
      onPress={() => {
        set(false)
        onRetry?.()
      }}
    />
  )
}

export function formatReps(e: { repsMin: number | null; repsMax: number | null; amrap: boolean; perSide: boolean }) {
  if (e.amrap) return 'max reps'
  const min = e.repsMin ?? 0
  const max = e.repsMax ?? min
  const reps = min === max ? `${min}` : `${min}–${max}`
  return `${reps}${e.perSide ? ' / side' : ''}`
}

export function formatRest(seconds: number | null) {
  if (!seconds) return null
  if (seconds < 90 || seconds % 60) return `${seconds}s rest`
  return `${seconds / 60} min rest`
}

const styles = StyleSheet.create({
  button: {
    height: 58,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: space.xl,
  },
  buttonSecondary: { backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  buttonGhost: { backgroundColor: 'transparent' },
  buttonRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  card: {
    backgroundColor: color.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
    padding: space.xl,
  },
  cardGlow: {
    borderColor: '#FF5B2455',
    shadowColor: color.ember,
    shadowOpacity: 0.25,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 10 },
  },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space.xl, paddingBottom: space.sm, backgroundColor: '#0A0A0BF0', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  chip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, alignSelf: 'flex-start' },
})
