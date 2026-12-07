import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { BlurView } from 'expo-blur'
import { Tabs } from 'expo-router'
import { Platform, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from '../../components/Icon'
import { Press, T } from '../../components/ui'
import { color, motion, radius, space } from '../../lib/theme'
import { useWatchToday } from '../../lib/watch'
import { useWidgetSync } from '../../lib/widget'

const TABS: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: 'Today', icon: 'today' },
  { name: 'plan', label: 'Plan', icon: 'plan' },
  { name: 'progress', label: 'Progress', icon: 'progress' },
  { name: 'you', label: 'You', icon: 'user' },
]
const TAB_W = 80

function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets()
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: withSpring(state.index * TAB_W, motion.spring) }] }))
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: Math.max(insets.bottom, space.md) + space.sm }]}>
      <View style={styles.bar}>
        {Platform.OS === 'web' ? <View style={[StyleSheet.absoluteFill, { backgroundColor: '#161618EE' }]} /> : <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />}
        <Animated.View style={[styles.pill, pill]} />
        {TABS.map((tab, i) => {
          const focused = state.index === i
          return (
            <Press
              key={tab.name}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={tab.label}
              onPress={() => {
                const route = state.routes[i]
                if (!focused) navigation.navigate(route.name)
              }}
              style={styles.tab}
            >
              <Icon name={tab.icon} size={20} tint={focused ? color.chalk : color.muted} />
              <T v="small" style={{ fontSize: 11, color: focused ? color.chalk : color.muted }}>
                {tab.label}
              </T>
            </Press>
          )
        })}
      </View>
    </View>
  )
}

export default function TabsLayout() {
  useWidgetSync()
  useWatchToday()
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: color.bg } }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.label }} />
      ))}
    </Tabs>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  bar: {
    flexDirection: 'row',
    borderRadius: radius.pill,
    overflow: 'hidden',
    padding: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
  },
  pill: { position: 'absolute', left: 6, top: 6, bottom: 6, width: TAB_W, borderRadius: radius.pill, backgroundColor: '#2A2A2F' },
  tab: { width: TAB_W, height: 52, alignItems: 'center', justifyContent: 'center', gap: 3 },
})
