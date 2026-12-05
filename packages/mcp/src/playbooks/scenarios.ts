import { z } from 'zod'

import { summary, uint128 } from '../schemas.js'

/** Probability denominator for both playbooks. */
export const basis = 10_000n

/** Cover-epoch average-price forecasts with reasons and normalized weights. */
export const forecast = z
  .array(
    z.strictObject({
      priceUsdc: uint128,
      probabilityBps: uint128.refine((value) => value > 0n && value <= basis),
      reason: summary,
    }),
  )
  .min(3)
  .max(5)
  .refine(
    (rows) =>
      rows.reduce((total, row) => total + row.probabilityBps, 0n) === basis,
    'Scenario probabilities must sum to 10000 basis points.',
  )

/** One set of price scenarios with basis-point probabilities. */
export type Forecast = z.output<typeof forecast>

/** Payout per cover unit at the specified average price. */
export function payout(
  priceUsdc: bigint,
  strikeUsdc: bigint,
  ceilingUsdc: bigint,
): bigint {
  if (priceUsdc <= strikeUsdc) return 0n
  return min(priceUsdc, ceilingUsdc) - strikeUsdc
}

/** Return the lower of two base-unit values. */
export function min(a: bigint, b: bigint): bigint {
  return a < b ? a : b
}

/** Return the higher of two base-unit values. */
export function max(a: bigint, b: bigint): bigint {
  if (a > b) return a
  return b
}

/** Divide a nonnegative amount and round up to a whole unit. */
export function ceilDiv(value: bigint, divisor: bigint): bigint {
  return (value + divisor - 1n) / divisor
}

/** Price one unit with a probability-weighted standard deviation and rate floor. */
export function pricePremium(parameters: {
  readonly scenarios: Forecast
  readonly strikeUsdc: bigint
  readonly ceilingUsdc: bigint
  readonly multiplierBps: bigint
  readonly capitalCostUsdc: bigint
  readonly minPremiumRateBps: bigint
}): {
  expectedPayoutUsdc: bigint
  payoutStdDevUsdc: bigint
  premiumUsdc: bigint
} {
  const {
    scenarios,
    strikeUsdc,
    ceilingUsdc,
    multiplierBps,
    capitalCostUsdc,
    minPremiumRateBps,
  } = parameters
  let firstMoment = 0n
  let secondMoment = 0n
  for (const { priceUsdc, probabilityBps } of scenarios) {
    const amount = payout(priceUsdc, strikeUsdc, ceilingUsdc)
    firstMoment += amount * probabilityBps
    secondMoment += amount ** 2n * probabilityBps
  }
  const varianceNumerator = basis * secondMoment - firstMoment ** 2n
  // ceil(sqrt(n)) preserves the final ceiling when combined with an integer numerator.
  const riskNumerator = ceilSqrt(varianceNumerator * multiplierBps ** 2n)
  const loadedPremium =
    capitalCostUsdc + ceilDiv(firstMoment * basis + riskNumerator, basis ** 2n)
  const floorPremium = ceilDiv(
    (ceilingUsdc - strikeUsdc) * minPremiumRateBps,
    basis,
  )
  return {
    expectedPayoutUsdc: firstMoment / basis,
    payoutStdDevUsdc: ceilDiv(ceilSqrt(varianceNumerator), basis),
    premiumUsdc: max(loadedPremium, floorPremium),
  }
}

function ceilSqrt(value: bigint) {
  if (value < 2n) return value
  let previous = 1n << BigInt(Math.ceil(value.toString(2).length / 2))
  for (;;) {
    const next = (previous + value / previous) / 2n
    if (next >= previous)
      return previous ** 2n === value ? previous : previous + 1n
    previous = next
  }
}
