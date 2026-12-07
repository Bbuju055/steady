import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type TextStyle } from 'react-native'
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, font, radius, space, type } from '../lib/theme'
import { Icon } from './Icon'
import { Press, T, tap } from './ui'

/**
 * A name you change in Edit mode: the text itself becomes the field, in the same style,
 * underlined. Return or tapping away saves; an empty value puts the old name back.
 */
export function NameField({
  value,
  onSave,
  v = 'title',
  maxLength = 80,
  label,
  placeholder,
  optional = false,
}: {
  value: string
  onSave: (next: string) => void
  v?: keyof typeof type
  maxLength?: number
  label: string
  placeholder?: string

  optional?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const lastSaved = useRef<string | null>(null)
  useEffect(() => {
    setDraft(value)
    lastSaved.current = null
  }, [value])

  const latest = useRef({ draft, value, onSave, optional })
  latest.current = { draft, value, onSave, optional }
  const save = () => {
    const { draft: d, value: v, onSave: send, optional: opt } = latest.current
    const next = d.trim()
    if (next === v || (!next && !opt) || next === lastSaved.current) return false
    lastSaved.current = next
    send(next)
    return true
  }
  useEffect(() => () => void save(), [])

  const commit = () => {
    if (!save() && !draft.trim() && !optional) setDraft(value)
  }

  return (
    <TextInput
      value={draft}
      onChangeText={setDraft}
      onBlur={commit}
      onSubmitEditing={commit}
      returnKeyType="done"
      blurOnSubmit
      maxLength={maxLength}
      selectionColor={color.ember}
      clearButtonMode="while-editing"
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={color.faint}
      style={[type[v] as TextStyle, styles.field]}
    />
  )
}

/** True while the on-screen keyboard is showing. */
export function useKeyboardVisible() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true))
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return visible
}

/**
 * A sheet that rises from the bottom. Tap the dim area or the close button to dismiss.
 * The keyboard never traps it: "Done" in the header or dragging the content closes it, and
 * the sheet shrinks above the keyboard so its footer button stays visible.
 */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardVisible()
  const { height } = useWindowDimensions()
  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {open ? (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(160)} style={StyleSheet.absoluteFill}>
            <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: color.overlay }]} onPress={keyboard ? () => Keyboard.dismiss() : onClose} accessibilityLabel={keyboard ? 'Hide keyboard' : 'Close'} />
          </Animated.View>
          <Animated.View entering={SlideInDown.springify().damping(22).stiffness(220)} exiting={SlideOutDown.duration(180)} style={[styles.sheet, { paddingBottom: keyboard ? space.md : insets.bottom + space.lg }]}>
            <Pressable onPress={() => Keyboard.dismiss()} accessible={false}>
              <View style={styles.grabber} />
              <View style={styles.sheetHead}>
                <T v="heading" style={{ flex: 1 }}>{title}</T>
                {keyboard ? (
                  <Press onPress={() => Keyboard.dismiss()} accessibilityLabel="Hide keyboard" style={styles.done}>
                    <T v="bodyStrong" style={{ color: color.ember, fontSize: 14 }}>Done</T>
                  </Press>
                ) : null}
                <Press onPress={onClose} accessibilityLabel="Close" style={styles.close}><Icon name="close" size={18} tint={color.muted} /></Press>
              </View>
            </Pressable>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: keyboard ? Math.max(140, height * 0.3) : Math.min(560, height * 0.7) }}
              contentContainerStyle={{ paddingBottom: space.lg }}
            >
              {children}
            </ScrollView>
            {footer}
          </Animated.View>
        </KeyboardAvoidingView>
      ) : null}
    </Modal>
  )
}

/** A compact − value + row for forms: sets, reps, rest. Holding a button repeats. */
export function NumberRow({ label, value, step = 1, min, max, onChange, format }: { label: string; value: number; step?: number; min: number; max: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const latest = useRef(value)
  latest.current = value
  const bump = (dir: 1 | -1) => {
    const next = Math.min(max, Math.max(min, latest.current + dir * step))
    if (next !== latest.current) {
      tap('light')
      latest.current = next
      onChange(next)
    }
  }
  const hold = (dir: 1 | -1) => {
    timer.current = setInterval(() => bump(dir), 110)
  }
  const release = () => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
  }
  useEffect(() => release, [])
  return (
    <View style={styles.numberRow}>
      <T v="body" style={{ flex: 1 }}>{label}</T>
      <Press haptic={null} onPress={() => bump(-1)} onLongPress={() => hold(-1)} onPressOut={release} accessibilityLabel={`Less ${label}`} style={styles.numBtn}><Icon name="minus" size={18} /></Press>
      <T v="numberSmall" style={{ minWidth: 64, textAlign: 'center', fontSize: 18 }}>{format ? format(value) : value}</T>
      <Press haptic={null} onPress={() => bump(1)} onLongPress={() => hold(1)} onPressOut={release} accessibilityLabel={`More ${label}`} style={styles.numBtn}><Icon name="plus" size={18} /></Press>
    </View>
  )
}

/** A segmented choice between two to four options. */
export function Segmented<V extends string>({ value, options, onChange }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  return (
    <View style={styles.segment} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value
        return (
          <Press key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.segmentItem, on && styles.segmentOn]}>
            <T v="bodyStrong" style={{ color: on ? color.chalk : color.muted, fontSize: 14 }}>{o.label}</T>
          </Press>
        )
      })}
    </View>
  )
}

export function FieldLabel({ children }: { children: string }) {
  return <T v="eyebrow" style={{ marginTop: space.xl, marginBottom: space.sm }}>{children}</T>
}

export function NoteInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      multiline
      submitBehavior="blurAndSubmit"
      returnKeyType="done"
      maxLength={2000}
      placeholder={placeholder}
      placeholderTextColor={color.faint}
      selectionColor={color.ember}
      style={styles.note}
    />
  )
}

export function Toast({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(200)} style={styles.toast} pointerEvents="none">
      <T v="small" style={{ color: color.chalk }}>{message}</T>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  field: { padding: 0, margin: 0, paddingBottom: 2, borderBottomWidth: 2, borderBottomColor: color.ember },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: space.xl, borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: color.lineStrong, marginTop: space.sm },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.lg },
  done: { height: 36, paddingHorizontal: space.md, borderRadius: 18, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center', marginRight: space.sm },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  numberRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  numBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' },
  segment: { flexDirection: 'row', backgroundColor: color.raised, borderRadius: radius.md, padding: 4, gap: 4 },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: space.md, borderRadius: radius.sm },
  segmentOn: { backgroundColor: color.lineStrong },
  note: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.text, backgroundColor: color.raised, borderRadius: radius.sm, padding: space.md, minHeight: 88, textAlignVertical: 'top' },
  toast: { position: 'absolute', alignSelf: 'center', bottom: 110, backgroundColor: color.raised, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: space.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
})
