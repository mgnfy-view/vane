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
import { expect, test, vi } from 'vitest'

import { buildBuyCover } from '../src/actions/build/wallet.js'
import { writeBuyCover } from '../src/actions/write/wallet.js'
import { abis } from '../src/constants/abis.js'
import { estimateCallGas } from '../src/utils/buildCall.js'
import { createVane } from '../src/createVane.js'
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
  const { to, data, value } = buildBuyCover(sdk.client, parameters)
  const account = { address: agent, type: 'json-rpc' } as const
  const transaction = { account, to, data, value, gas: 3_600_002n }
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
    async estimateGas(request: unknown) {
      assert.deepEqual(request, { account: agent, to, data, value })
      return 3_000_001n
    },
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
  assert.equal(
    explain(new Error('CONTRACT_REVERT_EXECUTED')).code,
    'CONTRACT_REVERT_EXECUTED',
  )
  assert.equal(
    explain(
      new Error('CONTRACT_REVERT_EXECUTED', {
        cause: new Error('INSUFFICIENT_PAYER_BALANCE'),
      }),
    ).code,
    'INSUFFICIENT_PAYER_BALANCE',
  )
  assert.equal(explain(new Error('INSUFFICIENT_GAS')).code, 'INSUFFICIENT_GAS')
})

test('settlement simulates and signs the same gas, including on estimate failure', async () => {
  const hash = `0x${'12'.repeat(32)}` as const
  const submit = vi.fn().mockResolvedValue(hash)
  const managed = createVane({
    network: 'testnet',
    deployment,
    managedSigner: { address: agent, submit },
  })
  const publicClient = managed.client.publicClient
  vi.spyOn(publicClient, 'getChainId').mockResolvedValue(296)
  const estimate = vi
    .spyOn(publicClient, 'estimateGas')
    .mockResolvedValueOnce(3_000_001n)
    .mockRejectedValueOnce(new Error('relay unavailable'))
  const simulate = vi
    .spyOn(publicClient, 'call')
    .mockResolvedValue({ data: undefined })
  vi.mocked(vi.spyOn(publicClient, 'waitForTransactionReceipt'), {
    partial: true,
  }).mockResolvedValue({ status: 'success', logs: [], transactionHash: hash })
  const batch = { vault, epoch: 0n, limit: 1n }
  await managed.write.settlePosition({ id: 1n })
  await managed.write.settleBatch(batch)
  const calls = [
    managed.build.settlePosition({ id: 1n }),
    managed.build.settleBatch(batch),
  ]
  for (const [i, call] of calls.entries()) {
    const request = {
      account: agent,
      to: call.to,
      data: call.data,
      value: call.value,
    }
    const gas = i === 0 ? 3_600_002n : 2_000_000n
    expect(estimate).toHaveBeenNthCalledWith(i + 1, request)
    expect(simulate).toHaveBeenNthCalledWith(i + 1, { ...request, gas })
    expect(submit).toHaveBeenNthCalledWith(i + 1, { ...call, gas })
  }
})

test('uses the tuned floor for low estimates and the action fallback on failure', async () => {
  const testnet = createVane({ network: 'testnet', deployment })
  const build = testnet.build
  const order = {
    vault,
    index: wallet,
    epoch: 0n,
    strike: 1n,
    ceiling: 2n,
    units: 1n,
    maxPremium: 1n,
  }
  const rows = [
    [build.buyCover({ wallet, orders: [order] }), 900_000n, 2_800_000n],
    [
      build.buyCover({ wallet, orders: [order, order] }),
      1_200_000n,
      3_100_000n,
    ],
    [build.settlePosition({ id: 1n }), 450_000n, 2_000_000n],
    [build.settleBatch({ vault, epoch: 0n, limit: 1n }), 500_000n, 2_000_000n],
    [
      build.settleBatch({ vault, epoch: 0n, limit: 16n }),
      4_250_000n,
      4_250_000n,
    ],
    [build.claimPayout({ vault, beneficiary: agent }), 250_000n, 2_000_000n],
    [build.withdraw({ wallet, amountUsdc: 1n }), 200_000n, 200_000n],
    [build.withdrawUnlocked({ vault, amountUsdc: 1n }), 250_000n, 250_000n],
    [
      build.transferUsdc({ recipient: wallet, amountUsdc: 1n }),
      200_000n,
      200_000n,
    ],
    [
      build.postPrice({
        vault,
        epoch: 0n,
        feed: wallet,
        strikeUsdc: 1n,
        ceilingUsdc: 3n,
        premiumUsdc: 1n,
        expirySec: 100n,
      }),
      550_000n,
      550_000n,
    ],
  ] as const
  const estimate = vi.spyOn(testnet.client.publicClient, 'estimateGas')
  for (const [call, floor, fallback] of rows) {
    expect(call.gas).toBe(floor)
    estimate
      .mockResolvedValueOnce(21_000n)
      .mockRejectedValueOnce(new Error('relay unavailable'))
    const parameters = { call, sender: agent }
    expect(await estimateCallGas(testnet.client, parameters)).toEqual({
      estimate: 21_000n,
      gas: floor,
    })
    expect(await estimateCallGas(testnet.client, parameters)).toEqual({
      gas: fallback,
    })
  }
})
