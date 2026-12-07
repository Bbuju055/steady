import Svg, { Circle, Polyline } from 'react-native-svg'
import { color } from '../lib/theme'

/** A small line of values, oldest to newest, with the latest point marked. */
export function Sparkline({ values, width, height, stroke = color.ember }: { values: number[]; width: number; height: number; stroke?: string }) {
  if (values.length < 2) return null
  const pad = 3
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const x = (i: number) => pad + (i * (width - pad * 2)) / (values.length - 1)
  const y = (v: number) => (max === min ? height / 2 : pad + (1 - (v - min) / span) * (height - pad * 2))
  const points = values.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  return (
    <Svg width={width} height={height}>
      <Polyline points={points} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r={3.5} fill={stroke} />
    </Svg>
  )
}
