/**
 * Steady design tokens. Dark, warm and quiet: chalk on iron, one ember accent.
 * Numbers are set in a mono face so weights and reps never jitter as they change.
 */
export const color = {
  bg: '#0A0A0B',
  surface: '#131315',
  raised: '#1B1B1E',
  line: '#26262A',
  lineStrong: '#34343A',
  chalk: '#F3F0EA',
  text: '#E9E6DF',
  muted: '#8D8A84',
  faint: '#5C5A56',
  ember: '#FF5B24',
  emberSoft: '#FF5B2422',
  emberDeep: '#C23C0E',
  sage: '#9BD39A',
  sageSoft: '#9BD39A1F',
  amber: '#F4C15D',
  amberSoft: '#F4C15D1F',
  danger: '#FF6B6B',
  overlay: '#000000B3',
} as const

export const font = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  black: 'Inter_800ExtraBold',
  mono: 'JetBrainsMono_500Medium',
  monoBold: 'JetBrainsMono_700Bold',
} as const

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const

export const radius = { sm: 10, md: 16, lg: 24, xl: 32, pill: 999 } as const

export const type = {
  display: { fontFamily: font.black, fontSize: 44, lineHeight: 46, letterSpacing: -1.6, color: color.chalk },
  title: { fontFamily: font.bold, fontSize: 28, lineHeight: 32, letterSpacing: -0.8, color: color.chalk },
  heading: { fontFamily: font.semibold, fontSize: 19, lineHeight: 24, letterSpacing: -0.3, color: color.chalk },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.text },
  bodyStrong: { fontFamily: font.semibold, fontSize: 15, lineHeight: 22, color: color.chalk },
  small: { fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: color.muted },
  eyebrow: { fontFamily: font.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 1.4, color: color.muted, textTransform: 'uppercase' as const },
  number: { fontFamily: font.monoBold, fontSize: 56, lineHeight: 60, letterSpacing: -2, color: color.chalk },
  numberSmall: { fontFamily: font.mono, fontSize: 15, lineHeight: 20, color: color.chalk },
} as const

export const motion = {
  spring: { damping: 18, stiffness: 180, mass: 0.9 },
  snappy: { damping: 22, stiffness: 320, mass: 0.7 },
  gentle: { damping: 26, stiffness: 110, mass: 1 },
} as const

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

/** Monday = 0, matching the API. */
export function todayIndex(d = new Date()) {
  return (d.getDay() + 6) % 7
}
