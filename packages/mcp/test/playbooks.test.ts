import { expect, test } from 'vitest'

import { wireDecisionSchema } from '@vane/sdk/hcs'

import { type Forecast, pricePremium } from '../src/playbooks/scenarios.js'

const scenario = (priceUsdc: bigint, probabilityBps: bigint) => ({
  priceUsdc,
  probabilityBps,
  reason: 'Fixture scenario',
})
const flat = [scenario(9n, 2500n), scenario(9n, 5000n), scenario(9n, 2500n)]
const volatile = [
  scenario(2n, 2500n),
  scenario(9n, 5000n),
  scenario(20n, 2500n),
]

test('zero-variance premiums preserve mean and add optional capital cost', () => {
  expect(price(flat)).toEqual({
    expectedPayoutUsdc: 4n,
    payoutStdDevUsdc: 0n,
    premiumUsdc: 4n,
  })
  expect(price(flat, 2n).premiumUsdc).toBe(6n)
})

test('weighted volatile payouts apply the multiplier and round only the final premium', () => {
  // Payouts 0, 4, 7 give a mean of 3.75 and variance of 6.1875.
  expect(price(volatile)).toEqual({
    expectedPayoutUsdc: 3n,
    payoutStdDevUsdc: 3n,
    premiumUsdc: 7n,
  })
  expect(price(volatile, 2n).premiumUsdc).toBe(9n)
  expect(price(volatile, 0n, 0n, 10_000n).premiumUsdc).toBe(7n)
  expect(
    price([scenario(5n, 5000n), scenario(6n, 2500n), scenario(6n, 2500n)])
      .premiumUsdc,
  ).toBe(1n)
})

test('shared HCS record kinds preserve Unix timestamps and exact numeric settings', () => {
  for (const [kind, data] of [
    ['guidance', { expirySec: '898398' }],
    ['usage', { expectedUsageUnits: '9007199254740993' }],
    ['desk', { payoutStdDevMultiplierBps: '12500' }],
  ] as const) {
    const decoded = wireDecisionSchema.parse({
      v: 1,
      uaid: 'agent',
      role: 'buyer',
      epoch: '0',
      kind,
      summary: 'Fixture settings',
      data,
    })
    expect(decoded).toMatchObject({ kind, epoch: 0n, data })
  }
})

function price(
  scenarios: Forecast,
  capitalCostUsdc = 0n,
  multiplierBps = 10_000n,
  minPremiumRateBps = 0n,
) {
  return pricePremium({
    scenarios,
    strikeUsdc: 5n,
    ceilingUsdc: 12n,
    multiplierBps,
    capitalCostUsdc,
    minPremiumRateBps,
  })
}
