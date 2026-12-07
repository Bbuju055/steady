import { Image, StyleSheet, View } from 'react-native'
import type { Exercise } from '../lib/api'
import { monogram } from '../lib/library'
import { color, font } from '../lib/theme'
import { FIGURE_THUMBS } from './figure3d/thumbs'
import { T } from './ui'

/** A still of the exercise's 3D figure, or its initials when it has no demo yet. */
export function LibraryThumb({ exercise, size, radius = 12 }: { exercise: Pick<Exercise, 'slug' | 'name'>; size: number; radius?: number }) {
  const src = FIGURE_THUMBS[exercise.slug]
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: radius }]}>
      {src ? (
        <Image source={src} style={{ width: size, height: size }} resizeMode="cover" fadeDuration={180} accessibilityIgnoresInvertColors />
      ) : (
        <T style={[styles.mono, { fontSize: Math.round(size / 4), lineHeight: Math.round(size / 4) + 4 }]}>{monogram(exercise.name)}</T>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  tile: { backgroundColor: '#141416', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  mono: { fontFamily: font.monoBold, color: color.faint, letterSpacing: 0.5 },
})
