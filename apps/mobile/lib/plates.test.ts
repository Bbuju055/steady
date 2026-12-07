import { describe, expect, it } from 'vitest'
import { plateMath } from './plates'

describe('plateMath', () => {
  it('loads the fewest plates per side', () => {
    expect(plateMath(135, 'lb')).toEqual({ perSide: [45], bar: 45 })
    expect(plateMath(185, 'lb')).toEqual({ perSide: [45, 25], bar: 45 })
    expect(plateMath(140, 'lb')).toEqual({ perSide: [45, 2.5], bar: 45 })
    expect(plateMath(100, 'kg')).toEqual({ perSide: [25, 15], bar: 20 })
    expect(plateMath(62.5, 'kg')).toEqual({ perSide: [20, 1.25], bar: 20 })
  })

  it('handles an empty bar, a weight under the bar, and loads the plates cannot make', () => {
    expect(plateMath(45, 'lb')).toEqual({ perSide: [], bar: 45 })
    expect(plateMath(30, 'lb')).toEqual({ underBar: true, bar: 45 })
    expect(plateMath(136, 'lb')).toEqual({ remainder: 0.5, perSide: [45], bar: 45 })
  })
})
