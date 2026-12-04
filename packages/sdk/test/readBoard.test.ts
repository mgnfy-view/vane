import assert from 'node:assert/strict'

import { type PublicClient } from 'viem'
import { test } from 'vitest'

import { readBoard } from '../src/actions/read/readBoard.js'
import { sdk, unknown, vault } from './fixtures.js'

test('board pins reads and retries a failing vault on the same block', async () => {
  const block = 20n
  let fail = true
  const client = {
    getBlockNumber: async () => block,
    async readContract({
      functionName,
      blockNumber,
      args,
    }: {
      functionName: string
      blockNumber: bigint
      args?: unknown[]
    }) {
      assert.equal(blockNumber, block)
      if (functionName === 'vaults') return [vault, unknown]
      if (args?.[0] === unknown && fail) throw new Error('vault call reverted')
      return []
    },
  } as unknown as PublicClient
  const vaneClient = { ...sdk.client, publicClient: client }
  const partial = await readBoard(vaneClient, { epoch: 1n })
  assert.deepEqual(
    partial.groups.map((group) => group.vault),
    [vault],
  )
  assert.deepEqual(partial.failedVaults, [unknown])
  fail = false
  assert.deepEqual(
    (await readBoard(vaneClient, { epoch: 1n })).failedVaults,
    [],
  )
})
