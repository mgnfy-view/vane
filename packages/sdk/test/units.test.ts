import assert from 'node:assert/strict'

import { test } from 'vitest'

import { units } from '../src/constants/units.js'

test('units preserve integer amounts and distinguish relay HBAR from tinybars', () => {
  assert.equal(units.parseUsdc('2.800001'), 2_800_001n)
  assert.equal(units.parsePrice('2.50'), 2_500_000n)
  assert.throws(() => units.parseUsdc('0.0000001'), RangeError)
  assert.equal(units.percentToBps('20.25'), 2_025n)
  assert.equal(units.parseHbar('10'), 10n ** 19n)
  assert.equal(units.parseTinybars('10'), 10n ** 9n)
})
