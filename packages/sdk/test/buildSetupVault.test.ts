import assert from 'node:assert/strict'

import {
  type Address,
  decodeFunctionData,
  encodeEventTopics,
  type TransactionReceipt,
} from 'viem'
import { test } from 'vitest'

import { abis } from '../src/constants/abis.js'
import { units } from '../src/constants/units.js'
import {
  address,
  agent,
  deployment,
  expiry,
  limits,
  owner,
  risk,
  sdk,
  unknown,
  vault,
  wallet,
} from './fixtures.js'

test('setup resolves risk and USDC calls from the expected creation receipt before funding the delegate', async () => {
  const [feed] = deployment.feeds
  assert.ok(feed)
  const valueWeibar = units.parseHbar('5')
  const walletFlow = await sdk.build.setupWallet({
    owner,
    agent,
    expirySec: expiry,
    limits,
    amountUsdc: 30_000_000n,
    valueWeibar,
  })
  const vaultFlow = await sdk.build.setupVault({
    owner,
    pricer: agent,
    expirySec: expiry,
    limits: [
      { feed, limits: risk },
      { feed: address(15), limits: risk },
    ],
    amountUsdc: 10_000_000n,
    valueWeibar,
  })
  const walletTopics = encodeEventTopics({
    abi: abis.factory,
    eventName: 'WalletCreated',
    args: { _owner: owner, _wallet: wallet, _agent: agent },
  })
  const vaultTopics = encodeEventTopics({
    abi: abis.market,
    eventName: 'VaultCreated',
    args: { _owner: owner, _vault: vault, _pricer: agent },
  })

  const [createWallet, fundWallet, fundAgent] = walletFlow
  assert.ok(
    createWallet?.kind === 'call' &&
      fundWallet?.kind === 'afterCreation' &&
      fundAgent?.kind === 'call',
  )
  assert.equal(createWallet.call.value, 0n)
  assert.deepEqual(
    decodeFunctionData({
      abi: abis.usdc,
      data: fundWallet.resolve(receiptFrom(deployment.factory, walletTopics))
        .data,
    }),
    { functionName: 'transfer', args: [wallet, 30_000_000n] },
  )
  assert.throws(
    () => fundWallet.resolve(receiptFrom(unknown, walletTopics)),
    /No matching wallet/,
  )
  assert.equal(fundAgent.call.to, agent)
  assert.equal(fundAgent.call.value, valueWeibar)

  assert.deepEqual(
    vaultFlow.map((step) => (step.kind === 'call' ? step.kind : step.action)),
    ['call', 'setRiskLimits', 'setRiskLimits', 'transferUsdc', 'call'],
  )
  const [createVault, setRisk, , fundVault] = vaultFlow
  assert.ok(
    createVault?.kind === 'call' &&
      setRisk?.kind === 'afterCreation' &&
      fundVault?.kind === 'afterCreation',
  )
  assert.equal(createVault.call.value, 0n)
  const vaultReceipt = receiptFrom(deployment.market, vaultTopics)
  assert.deepEqual(
    setRisk.resolve(vaultReceipt),
    sdk.build.setRiskLimits({ vault, feed, limits: risk }),
  )
  assert.deepEqual(
    decodeFunctionData({
      abi: abis.usdc,
      data: fundVault.resolve(vaultReceipt).data,
    }),
    { functionName: 'transfer', args: [vault, 10_000_000n] },
  )
})

function receiptFrom(
  address: Address,
  topics: ReturnType<typeof encodeEventTopics>,
): TransactionReceipt {
  // The resolver reads only receipt status, emitter, and the encoded event.
  return {
    status: 'success',
    logs: [{ address, topics, data: '0x' }],
  } as unknown as TransactionReceipt
}
