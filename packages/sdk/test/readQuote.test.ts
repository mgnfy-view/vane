import assert from 'node:assert/strict'

import {
  ContractFunctionRevertedError,
  encodeErrorResult,
  type PublicClient,
} from 'viem'
import { test } from 'vitest'

import { readQuote } from '../src/actions/read/readQuote.js'
import { abis } from '../src/constants/abis.js'
import { deployment, sdk, vault } from './fixtures.js'

test('returns an unavailable quote when the vault revert bubbles up through the market', async () => {
  const [feed] = deployment.feeds
  assert.ok(feed)
  const order = {
    vault,
    index: feed,
    epoch: 0n,
    strike: 1_000_000n,
    ceiling: 3_000_000n,
    units: 2n,
    maxPremium: 500_000n,
  }
  const data = encodeErrorResult({
    abi: abis.vault,
    errorName: 'VaneVault__StaleOffer',
  })
  // The market ABI cannot decode this selector; the SDK must use the raw bytes.
  const revert = new ContractFunctionRevertedError({
    abi: abis.market,
    data,
    functionName: 'quote',
  })
  // The transport stub implements the only RPC action used by this test.
  const publicClient = {
    readContract: async () => {
      throw revert
    },
  } as unknown as PublicClient

  const result = await readQuote({ ...sdk.client, publicClient }, { order })

  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.reason.code, 'VaneVault__StaleOffer')
})
