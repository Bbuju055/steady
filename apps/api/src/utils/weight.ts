/**
 * Weight conversion.
 *
 * CANONICAL UNIT: All weights stored internally as KG (kilograms)
 *
 * API boundary rule:
 *   Accept EITHER weightKg OR (weight + unit), never both
 *   Normalize immediately to weightKg
 *   Store only kg
 *   Round only when rendering or suggesting
 */

import { DisplayWeightUnit } from '@prisma/client'

// Exact by definition.
const KG_PER_LB = 0.45359237
const LB_PER_KG = 1 / KG_PER_LB

const DISPLAY_INCREMENT_KG = 0.5
const DISPLAY_INCREMENT_LBS = 2.5

const SUGGESTION_INCREMENT_KG = 2.5
const SUGGESTION_INCREMENT_LBS = 5

const MIN_WEIGHT_KG = 0
export const MAX_WEIGHT_KG = 500

/**
 * Convert kilograms to pounds
 */
export function kgToLbs(kg: number): number {
  return kg * LB_PER_KG
}

/**
 * Convert pounds to kilograms
 */
export function lbsToKg(lbs: number): number {
  return lbs * KG_PER_LB
}

/**
 * Round for display in UI (logged weights, history)
 * Returns numeric value in the target display unit
 *
 * USE: UI rendering only, never persist the return value
 */
export function roundForDisplay(
  weightKg: number,
  displayUnit: DisplayWeightUnit
): number {
  if (displayUnit === DisplayWeightUnit.KG) {
    return Math.round(weightKg / DISPLAY_INCREMENT_KG) * DISPLAY_INCREMENT_KG
  } else {
    const lbs = kgToLbs(weightKg)
    return Math.round(lbs / DISPLAY_INCREMENT_LBS) * DISPLAY_INCREMENT_LBS
  }
}

/**
 * Round suggested weight to nearest practical plate increment
 * Returns KG always (safe for storage in *Kg fields)
 *
 * Rounds in the context of user's display unit preference:
 * - KG user: rounds to 2.5kg increments
 * - LBS user: rounds to 5lb increments, converts back to kg
 *
 * USE: Before writing to suggestedWeightKg or any *Kg field
 */
export function roundSuggestionKg(
  weightKg: number,
  displayUnit: DisplayWeightUnit
): number {
  if (displayUnit === DisplayWeightUnit.KG) {
    return Math.round(weightKg / SUGGESTION_INCREMENT_KG) * SUGGESTION_INCREMENT_KG
  } else {
    const lbs = kgToLbs(weightKg)
    const roundedLbs = Math.round(lbs / SUGGESTION_INCREMENT_LBS) * SUGGESTION_INCREMENT_LBS
    return lbsToKg(roundedLbs)
  }
}

interface WeightInputKg {
  weightKg: number
  weight?: never
  unit?: never
}

interface WeightInputWithUnit {
  weight: number
  unit: DisplayWeightUnit
  weightKg?: never
}

export type WeightInput = WeightInputKg | WeightInputWithUnit

/**
 * Validate and normalize weight input from API
 *
 * Accepts EITHER:
 *   { weightKg: number }
 *   { weight: number, unit: DisplayWeightUnit }
 *
 * Rejects:
 *   Mixed inputs (both weightKg and weight/unit present)
 *   Missing unit when weight is provided
 *   Orphan unit without weight
 *   Out-of-bounds values
 *
 * Returns weightKg for storage
 */
export function normalizeWeightInput(input: unknown): number {
  if (typeof input !== 'object' || input === null) {
    throw new WeightValidationError('Weight input must be an object')
  }

  const obj = input as Record<string, unknown>
  const hasWeightKg = 'weightKg' in obj
  const hasWeight = 'weight' in obj
  const hasUnit = 'unit' in obj

  if (hasWeightKg && (hasWeight || hasUnit)) {
    throw new WeightValidationError(
      'Cannot provide both weightKg and weight/unit. Use one format only.'
    )
  }

  if (hasWeightKg) {
    const weightKg = obj.weightKg
    assertValidWeightKg(weightKg, 'weightKg')
    return weightKg as number
  }

  if (hasWeight) {
    if (!hasUnit) {
      throw new WeightValidationError('When providing weight, unit is required')
    }

    const weight = obj.weight
    const unit = obj.unit

    if (typeof weight !== 'number') {
      throw new WeightValidationError('weight must be a number')
    }

    if (unit !== DisplayWeightUnit.LBS && unit !== DisplayWeightUnit.KG) {
      throw new WeightValidationError('unit must be LBS or KG')
    }

    const weightKg = unit === DisplayWeightUnit.KG ? weight : lbsToKg(weight)
    assertValidWeightKg(weightKg, 'weightKg (after conversion)')
    return weightKg
  }

  if (hasUnit && !hasWeight) {
    throw new WeightValidationError('unit provided without weight')
  }

  throw new WeightValidationError(
    'Invalid weight input: provide either { weightKg } or { weight, unit }'
  )
}

/**
 * Assert that a value is a valid weight in KG
 * Enforces bounds: 0 <= weightKg <= 500
 */
export function assertValidWeightKg(
  value: unknown,
  fieldName: string
): asserts value is number {
  if (typeof value !== 'number') {
    throw new WeightValidationError(`${fieldName} must be a number`)
  }
  if (!Number.isFinite(value)) {
    throw new WeightValidationError(`${fieldName} must be a finite number`)
  }
  if (value < MIN_WEIGHT_KG) {
    throw new WeightValidationError(`${fieldName} cannot be negative`)
  }
  if (value > MAX_WEIGHT_KG) {
    throw new WeightValidationError(
      `${fieldName} exceeds maximum (${MAX_WEIGHT_KG}kg)`
    )
  }
}

/**
 * Custom error for weight validation failures
 */
export class WeightValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WeightValidationError'
  }
}
