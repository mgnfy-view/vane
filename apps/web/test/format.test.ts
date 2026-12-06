import { expect, test } from 'vitest'

import { price, usdc } from '../lib/format'

test('prices round to cents, carry into thousands, and retain bigint precision', () => {
  expect(price(0n)).toBe('0.00')
  expect(price(20_012_007n)).toBe('20.01')
  expect(price(999_995_000n)).toBe('1,000.00')
  expect(price(9_007_199_254_740_993_005_000n)).toBe('9,007,199,254,740,993.01')
  expect(usdc(20_012_007n)).toBe('20.012007')
})
