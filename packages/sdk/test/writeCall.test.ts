import assert from 'node:assert/strict'

import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem'
import { test } from 'vitest'

import { buildBuyCover } from '../src/actions/build/wallet.js'
import { writeBuyCover } from '../src/actions/write/wallet.js'
import { abis } from '../src/constants/abis.js'
import { explain } from '../src/explain.js'
import { agent, deployment, limits, sdk, vault, wallet } from './fixtures.js'

test('simulates the exact agent purchase, stops on guardrail failures, and decodes the confirmed buy', async () => {
  const [index] = deployment.feeds
  assert.ok(index)
  const order = {
    vault,
    index,
    epoch: 3n,
    strike: 1_000_000n,
    ceiling: 3_000_000n,
    units: 2n,
    maxPremium: 500_000n,
  }
  const parameters = { wallet, orders: [order] }
  const { to, data, value, gas } = buildBuyCover(sdk.client, parameters)
  const account = { address: agent, type: 'json-rpc' } as const
  const transaction = { account, to, data, value, gas }
  const hash = `0x${'12'.repeat(32)}` as const
  const trace: string[] = []
  let chainId = 295
  let exceedsAllowance = false

  // Only the receipt fields consumed by the write path are needed at this boundary.
  const receipt = {
    status: 'success',
    transactionHash: hash,
    logs: [
      {
        address: wallet,
        topics: encodeEventTopics({
          abi: abis.wallet,
          eventName: 'CoverBought',
          args: { _epoch: order.epoch },
        }),
        data: encodeAbiParameters(
          [{ type: 'uint256' }, { type: 'uint256' }, { type: 'bool' }],
          [order.maxPremium, order.units, true],
        ),
      },
    ],
  } as unknown as TransactionReceipt
  const publicClient = {
    async call(request: unknown) {
      trace.push('simulate')
      assert.deepEqual(request, transaction)
      if (exceedsAllowance) {
        const data = encodeErrorResult({
          abi: abis.wallet,
          errorName: 'VaneWallet__AgentAllowanceExceeded',
        })
        throw { cause: { data } }
      }
      return {}
    },
    async waitForTransactionReceipt(request: { hash: string }) {
      trace.push('confirm')
      assert.equal(request.hash, hash)
      return receipt
    },
  } as unknown as PublicClient
  const walletClient = {
    account,
    getChainId: async () => chainId,
    async sendTransaction(request: unknown) {
      trace.push('send')
      assert.deepEqual(request, { ...transaction, chain: sdk.client.chain })
      return hash
    },
  } as unknown as WalletClient
  const client = { ...sdk.client, publicClient, walletClient }

  assert.equal(to, wallet)
  assert.deepEqual(decodeFunctionData({ abi: abis.wallet, data }), {
    functionName: 'buyCover',
    args: [[order]],
  })
  await assert.rejects(writeBuyCover(client, parameters), /Hedera network/)
  assert.deepEqual(trace, [])

  chainId = 296
  exceedsAllowance = true
  const walletUsage = {
    wallet,
    epoch: order.epoch,
    premium: 4_000_000n,
    agentPremium: 2_800_000n,
    limits: { ...limits, agentAllowance: 3_000_000n },
  }
  await assert.rejects(writeBuyCover(client, parameters), (error: unknown) => {
    const reason = explain(error, {
      wallet: walletUsage,
      address: wallet,
      epoch: order.epoch,
    })
    assert.equal(reason.code, 'VaneWallet__AgentAllowanceExceeded')
    assert.match(reason.sentence, /2\.8 of 3 USDC/)
    return true
  })
  assert.deepEqual(trace, ['simulate'])

  exceedsAllowance = false
  const result = await writeBuyCover(client, parameters)

  assert.equal(result.transactionHash, hash)
  const [event] = result.events
  assert.ok(event && 'eventName' in event)
  assert.equal(event.eventName, 'CoverBought')
  assert.deepEqual(trace, ['simulate', 'simulate', 'send', 'confirm'])
})

test('explains the Hashio gas-limit status when preflight returns no ABI error', () => {
  const relay = new Error(
    '[Request ID: example] execution reverted: CONTRACT_REVERT_EXECUTED, INSUFFICIENT_GAS',
  )
  const failure = new Error('Call failed', { cause: relay })
  assert.equal(explain(failure).code, 'INSUFFICIENT_GAS')
  assert.match(explain(failure).sentence, /gas limit is too low/)
  assert.equal(explain(new Error('CONTRACT_REVERT_EXECUTED')).code, 'unknown')
})
