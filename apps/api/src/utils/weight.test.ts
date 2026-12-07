import { DisplayWeightUnit } from '@prisma/client'
import {
  kgToLbs,
  lbsToKg,
  roundForDisplay,
  roundSuggestionKg,
  normalizeWeightInput,
  assertValidWeightKg,
  WeightValidationError,
  MAX_WEIGHT_KG,
} from './weight'

describe('kgToLbs', () => {
  test('converts 1kg to ~2.205 lbs', () => {
    expect(kgToLbs(1)).toBeCloseTo(2.20462, 4)
  })

  test('converts 100kg to ~220.46 lbs', () => {
    expect(kgToLbs(100)).toBeCloseTo(220.462, 2)
  })

  test('converts 0kg to 0 lbs', () => {
    expect(kgToLbs(0)).toBe(0)
  })
})

describe('lbsToKg', () => {
  test('converts 1lb to ~0.454 kg', () => {
    expect(lbsToKg(1)).toBeCloseTo(0.45359237, 6)
  })

  test('converts 100lbs to ~45.36 kg', () => {
    expect(lbsToKg(100)).toBeCloseTo(45.359, 2)
  })

  test('converts 0lbs to 0 kg', () => {
    expect(lbsToKg(0)).toBe(0)
  })
})

describe('round-trip conversion', () => {
  test('lbsToKg(kgToLbs(x)) ≈ x', () => {
    const original = 50
    const roundTrip = lbsToKg(kgToLbs(original))
    expect(roundTrip).toBeCloseTo(original, 10)
  })

  test('kgToLbs(lbsToKg(x)) ≈ x', () => {
    const original = 100
    const roundTrip = kgToLbs(lbsToKg(original))
    expect(roundTrip).toBeCloseTo(original, 10)
  })
})

describe('roundForDisplay', () => {
  describe('KG display (0.5kg increment)', () => {
    test('22.3 → 22.5', () => {
      expect(roundForDisplay(22.3, DisplayWeightUnit.KG)).toBe(22.5)
    })

    test('22.1 → 22.0', () => {
      expect(roundForDisplay(22.1, DisplayWeightUnit.KG)).toBe(22.0)
    })

    test('22.25 → 22.5 (rounds up at midpoint)', () => {
      expect(roundForDisplay(22.25, DisplayWeightUnit.KG)).toBe(22.5)
    })

    test('0 → 0', () => {
      expect(roundForDisplay(0, DisplayWeightUnit.KG)).toBe(0)
    })
  })

  describe('LBS display (2.5lb increment)', () => {
    test('22.68kg (50lbs) → 50', () => {
      expect(roundForDisplay(22.68, DisplayWeightUnit.LBS)).toBe(50)
    })

    test('23.5kg (~51.8lbs) → 52.5', () => {
      expect(roundForDisplay(23.5, DisplayWeightUnit.LBS)).toBe(52.5)
    })

    test('0 → 0', () => {
      expect(roundForDisplay(0, DisplayWeightUnit.LBS)).toBe(0)
    })
  })
})

describe('roundSuggestionKg', () => {
  describe('KG user (2.5kg increment)', () => {
    test('23.75 → 25.0 (midpoint rounds up)', () => {
      expect(roundSuggestionKg(23.75, DisplayWeightUnit.KG)).toBe(25.0)
    })

    test('24.0 → 25.0 (closer to 25 than 22.5)', () => {
      expect(roundSuggestionKg(24.0, DisplayWeightUnit.KG)).toBe(25.0)
    })

    test('23.7 → 22.5 (closer to 22.5 than 25)', () => {
      expect(roundSuggestionKg(23.7, DisplayWeightUnit.KG)).toBe(22.5)
    })

    test('21.2 → 20.0', () => {
      expect(roundSuggestionKg(21.2, DisplayWeightUnit.KG)).toBe(20.0)
    })

    test('22.5 → 22.5 (already on increment)', () => {
      expect(roundSuggestionKg(22.5, DisplayWeightUnit.KG)).toBe(22.5)
    })

    test('0 → 0', () => {
      expect(roundSuggestionKg(0, DisplayWeightUnit.KG)).toBe(0)
    })
  })

  describe('LBS user (5lb increment, returns KG)', () => {
    test('returns KG, not LBS', () => {
      const result = roundSuggestionKg(22.68, DisplayWeightUnit.LBS)

      expect(result).toBeCloseTo(lbsToKg(50), 2)
    })

    test('24kg (~52.9lbs) → rounds to 55lbs → back to ~24.95kg', () => {
      const result = roundSuggestionKg(24, DisplayWeightUnit.LBS)

      expect(result).toBeCloseTo(lbsToKg(55), 2)
    })

    test('20kg (~44.1lbs) → rounds to 45lbs → back to ~20.41kg', () => {
      const result = roundSuggestionKg(20, DisplayWeightUnit.LBS)
      expect(result).toBeCloseTo(lbsToKg(45), 2)
    })

    test('0 → 0', () => {
      expect(roundSuggestionKg(0, DisplayWeightUnit.LBS)).toBe(0)
    })
  })
})

describe('normalizeWeightInput', () => {
  describe('valid inputs', () => {
    test('{ weightKg: 50 } → 50', () => {
      expect(normalizeWeightInput({ weightKg: 50 })).toBe(50)
    })

    test('{ weight: 110, unit: LBS } → ~49.9kg', () => {
      const result = normalizeWeightInput({
        weight: 110,
        unit: DisplayWeightUnit.LBS,
      })
      expect(result).toBeCloseTo(lbsToKg(110), 2)
    })

    test('{ weight: 50, unit: KG } → 50', () => {
      expect(
        normalizeWeightInput({ weight: 50, unit: DisplayWeightUnit.KG })
      ).toBe(50)
    })

    test('{ weightKg: 0 } → 0', () => {
      expect(normalizeWeightInput({ weightKg: 0 })).toBe(0)
    })
  })

  describe('rejects mixed inputs', () => {
    test('rejects { weightKg: 50, weight: 110, unit: LBS }', () => {
      expect(() =>
        normalizeWeightInput({
          weightKg: 50,
          weight: 110,
          unit: DisplayWeightUnit.LBS,
        })
      ).toThrow(WeightValidationError)
      expect(() =>
        normalizeWeightInput({
          weightKg: 50,
          weight: 110,
          unit: DisplayWeightUnit.LBS,
        })
      ).toThrow('Cannot provide both weightKg and weight/unit')
    })

    test('rejects { weightKg: 50, unit: KG }', () => {
      expect(() =>
        normalizeWeightInput({ weightKg: 50, unit: DisplayWeightUnit.KG })
      ).toThrow(WeightValidationError)
    })

    test('rejects { weightKg: 50, weight: 50 }', () => {
      expect(() => normalizeWeightInput({ weightKg: 50, weight: 50 })).toThrow(
        WeightValidationError
      )
    })
  })

  describe('rejects incomplete inputs', () => {
    test('rejects { weight: 110 } (no unit)', () => {
      expect(() => normalizeWeightInput({ weight: 110 })).toThrow(
        'When providing weight, unit is required'
      )
    })

    test('rejects { unit: KG } (no weight)', () => {
      expect(() =>
        normalizeWeightInput({ unit: DisplayWeightUnit.KG })
      ).toThrow('unit provided without weight')
    })

    test('rejects empty object', () => {
      expect(() => normalizeWeightInput({})).toThrow(WeightValidationError)
    })

    test('rejects null', () => {
      expect(() => normalizeWeightInput(null)).toThrow(WeightValidationError)
    })

    test('rejects non-object', () => {
      expect(() => normalizeWeightInput(50)).toThrow(WeightValidationError)
    })
  })

  describe('rejects invalid values', () => {
    test('rejects negative weightKg', () => {
      expect(() => normalizeWeightInput({ weightKg: -1 })).toThrow('negative')
    })

    test('rejects weightKg exceeding max', () => {
      expect(() => normalizeWeightInput({ weightKg: 501 })).toThrow(
        `exceeds maximum (${MAX_WEIGHT_KG}kg)`
      )
    })

    test('rejects NaN', () => {
      expect(() => normalizeWeightInput({ weightKg: NaN })).toThrow(
        'finite number'
      )
    })

    test('rejects Infinity', () => {
      expect(() => normalizeWeightInput({ weightKg: Infinity })).toThrow(
        'finite number'
      )
    })

    test('rejects non-numeric weight', () => {
      expect(() =>
        normalizeWeightInput({ weight: '50', unit: DisplayWeightUnit.KG })
      ).toThrow('must be a number')
    })
  })
})

describe('assertValidWeightKg', () => {
  test('passes for valid number', () => {
    expect(() => assertValidWeightKg(50, 'test')).not.toThrow()
  })

  test('passes for 0', () => {
    expect(() => assertValidWeightKg(0, 'test')).not.toThrow()
  })

  test('passes for MAX_WEIGHT_KG', () => {
    expect(() => assertValidWeightKg(MAX_WEIGHT_KG, 'test')).not.toThrow()
  })

  test('throws for negative', () => {
    expect(() => assertValidWeightKg(-1, 'test')).toThrow('negative')
  })

  test('throws for value exceeding max', () => {
    expect(() => assertValidWeightKg(501, 'test')).toThrow('exceeds maximum')
  })

  test('throws for non-number', () => {
    expect(() => assertValidWeightKg('50', 'test')).toThrow('must be a number')
  })

  test('throws for NaN', () => {
    expect(() => assertValidWeightKg(NaN, 'test')).toThrow('finite number')
  })

  test('throws for Infinity', () => {
    expect(() => assertValidWeightKg(Infinity, 'test')).toThrow('finite number')
  })
})

describe('persistence invariants', () => {
  test('roundSuggestionKg always returns a number (kg)', () => {
    const kgResult = roundSuggestionKg(25, DisplayWeightUnit.KG)
    const lbsResult = roundSuggestionKg(25, DisplayWeightUnit.LBS)

    expect(typeof kgResult).toBe('number')
    expect(typeof lbsResult).toBe('number')

    expect(kgResult).toBeGreaterThanOrEqual(0)
    expect(lbsResult).toBeGreaterThanOrEqual(0)
    expect(kgResult).toBeLessThanOrEqual(MAX_WEIGHT_KG)
    expect(lbsResult).toBeLessThanOrEqual(MAX_WEIGHT_KG)
  })

  test('normalizeWeightInput always returns kg regardless of input unit', () => {
    const fromKg = normalizeWeightInput({ weightKg: 50 })
    const fromLbs = normalizeWeightInput({
      weight: 110,
      unit: DisplayWeightUnit.LBS,
    })

    expect(fromKg).toBe(50)
    expect(fromLbs).toBeCloseTo(49.9, 0)
  })
})
