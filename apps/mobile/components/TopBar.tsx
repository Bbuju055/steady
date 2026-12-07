import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { color, radius, space } from '../lib/theme'
import { Icon } from './Icon'
import { Press, T } from './ui'

export function TopBar({ title, right, icon = 'back', onBack }: { title?: string; right?: ReactNode; icon?: 'back' | 'close'; onBack?: () => void }) {
  const router = useRouter()
  return (
    <View style={styles.row}>
      <Press accessibilityLabel={icon === 'back' ? 'Back' : 'Close'} onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/(tabs)')))} style={styles.btn}>
        <Icon name={icon} size={20} />
      </Press>
      {title ? <T v="bodyStrong" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>{title}</T> : <View style={{ flex: 1 }} />}
      <View style={{ minWidth: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, height: 48 },
  btn: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
})
