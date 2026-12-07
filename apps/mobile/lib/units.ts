export const LB_PER_KG = 2.20462

/** A stored kg weight in the person's unit, rounded to what a gym can load (0.25 kg or 0.5 lb). */
export const fromKg = (w: number, kg: boolean) => (kg ? Math.round(w * 4) / 4 : Math.round(w * LB_PER_KG * 2) / 2)

/** A weight in the person's unit, back to kg for storage. */
export const toKg = (w: number, kg: boolean) => Math.round((kg ? w : w / LB_PER_KG) * 1000) / 1000
