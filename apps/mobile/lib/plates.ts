/** Plates per side for a barbell load, from the usual gym set (largest first). */

const PLATES = { lb: [45, 35, 25, 10, 5, 2.5], kg: [25, 20, 15, 10, 5, 2.5, 1.25] } as const
/** A standard Olympic bar. */
export const BAR = { lb: 45, kg: 20 } as const

export type PlateMath = { perSide: number[]; bar: number } | { underBar: true; bar: number } | { remainder: number; perSide: number[]; bar: number }

export function plateMath(total: number, unit: 'lb' | 'kg'): PlateMath {
  const bar = BAR[unit]
  if (total < bar) return { underBar: true, bar }
  let side = Math.round(((total - bar) / 2) * 100) / 100
  const perSide: number[] = []
  for (const p of PLATES[unit]) {
    while (side + 1e-9 >= p) {
      perSide.push(p)
      side = Math.round((side - p) * 100) / 100
    }
  }
  return side > 0 ? { remainder: side, perSide, bar } : { perSide, bar }
}
