import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { color, radius, space } from '../lib/theme'
import { Icon, type IconName } from './Icon'
import { Press, T } from './ui'

/** A titled group of rows, as on the You tab. */
export function Group({ title, children, note }: { title?: string; children: ReactNode; note?: string }) {
  return (
    <View style={{ marginTop: space.xl }}>
      {title ? <T v="eyebrow" style={{ marginBottom: space.sm, marginLeft: 4 }}>{title}</T> : null}
      <View style={styles.group}>{children}</View>
      {note ? <T v="small" style={{ marginTop: space.sm, marginHorizontal: 4, color: color.faint }}>{note}</T> : null}
    </View>
  )
}

export function Row({ label, hint, icon, children, onPress, danger, last }: { label: string; hint?: string; icon?: IconName; children?: ReactNode; onPress?: () => void; danger?: boolean; last: boolean }) {
  const body = (
    <>
      {icon ? <Icon name={icon} size={18} tint={color.muted} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <T v="bodyStrong" numberOfLines={1} style={danger ? { color: color.danger } : undefined}>{label}</T>
        {hint ? <T v="small" numberOfLines={3}>{hint}</T> : null}
      </View>
      {children}
      {onPress ? <Icon name="chevron" size={16} tint={color.faint} /> : null}
    </>
  )
  const style = [styles.row, !last && styles.rowLine]
  return onPress ? (
    <Press onPress={onPress} accessibilityLabel={label} style={style}>{body}</Press>
  ) : (
    <View style={style}>{body}</View>
  )
}

/** One choice in a list of choices (radio). */
export function Choice({ label, hint, selected, onPress, last, tag }: { label: string; hint: string; selected: boolean; onPress: () => void; last: boolean; tag?: string }) {
  return (
    <Press
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={[styles.row, { alignItems: 'flex-start' }, !last && styles.rowLine]}
    >
      <View style={[styles.radio, selected && { borderColor: color.ember }]}>{selected ? <View style={styles.dot} /> : null}</View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <T v="bodyStrong">{label}</T>
          {tag ? <View style={styles.tag}><T v="small" style={{ fontSize: 11, color: color.muted }}>{tag}</T></View> : null}
        </View>
        <T v="small">{hint}</T>
      </View>
    </Press>
  )
}

const styles = StyleSheet.create({
  group: { borderRadius: radius.md, backgroundColor: color.surface, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.lg, paddingVertical: space.md },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: color.lineStrong, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.ember },
  tag: { borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong, borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 1 },
})
