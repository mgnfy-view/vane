import { createHmac } from 'node:crypto'

import { custom } from 'viem'
import { expect, test } from 'vitest'

import {
  createVane,
  encodeAgentIdentityUri,
  encodeSignRequest,
} from '@vane/sdk'

import { verifyApproval } from '../lib/verifyApproval'

const owner = '0x1000000000000000000000000000000000000001'
const agent = '0x1000000000000000000000000000000000000002'
const deployment = {
  market: '0x1000000000000000000000000000000000000003',
  factory: '0x1000000000000000000000000000000000000004',
  lens: '0x1000000000000000000000000000000000000005',
  usdc: '0x1000000000000000000000000000000000000006',
} as const
const secret = 'fixture-secret-for-approval-verification'
const hash = `0x${'12'.repeat(32)}`

test('returns recognized wallet setup details and a deployment checkpoint', async () => {
  const sdk = fixtureSdk()
  const call = sdk.build.createWallet({
    agent,
    expirySec: 2_000_000_000n,
    limits: {
      epochPremiumBudget: 20_000_000n,
      agentAllowance: 10_000_000n,
      maxPremiumRateBps: 2000n,
      defaultCoverUnits: 12n,
    },
  })

  const review = await verifyApproval(sdk, secret, sign(call), owner)

  expect(review).toMatchObject({
    signer: owner,
    label: 'Set up buyer wallet',
    chainId: 296,
    checkpoint: { number: '5', hash },
  })
  expect(review.summaries[0]).toContain('Wallet budget 20 USDC')
})

test('rejects modified, foreign-signer, and unrecognized approval calls', async () => {
  const sdk = fixtureSdk()
  const call = {
    to: deployment.factory,
    data: '0xdeadbeef' as const,
    value: 0n,
    gas: 100_000n,
  }
  const signed = sign(call)

  await expect(
    verifyApproval(
      sdk,
      secret,
      { ...signed, payload: `${signed.payload}A` },
      owner,
    ),
  ).rejects.toThrow('signature')
  await expect(verifyApproval(sdk, secret, signed, agent)).rejects.toThrow(
    'different signer',
  )
  await expect(verifyApproval(sdk, secret, signed, owner)).rejects.toThrow(
    'could not be recognized',
  )
})

test('renders canonical identity registration and refresh approvals for the connected owner', async () => {
  const sdk = fixtureSdk()
  const agentUri = encodeAgentIdentityUri({
    role: 'buyer',
    mcpUrl: 'https://vane.example/mcp',
    topicId: '0.0.4321',
    account: '0x1000000000000000000000000000000000000007',
    delegate: agent,
  })
  const register = sdk.build.registerAgentIdentity({ agentUri })
  const refresh = sdk.build.updateAgentIdentity({ agentId: 17n, agentUri })

  const registered = await verifyApproval(
    sdk,
    secret,
    sign(register, 'Register buyer identity'),
    owner,
  )
  const refreshed = await verifyApproval(
    sdk,
    secret,
    sign(refresh, 'Refresh buyer identity'),
    owner,
  )

  expect(registered.summaries[0]).toContain(
    "Register your agent's identity (ERC-8004)",
  )
  expect(registered.summaries[0]).toContain('Decision topic 0.0.4321')
  expect(registered.summaries[0]).toContain(`Delegate ${agent}`)
  expect(refreshed.summaries[0]).toContain(
    "Update your agent's identity (ERC-8004). Agent #17",
  )
  expect(refreshed.checkpoint).toEqual({ number: '5', hash })
})

function fixtureSdk() {
  return createVane({
    network: 'testnet',
    deployment,
    transport: custom({
      async request({ method }) {
        if (method === 'eth_blockNumber') return '0xa'
        if (method === 'eth_getBlockByNumber')
          return { number: '0x5', hash, timestamp: '0x65' }
        throw new Error(`Unexpected RPC method ${method}`)
      },
    }),
  })
}

function sign(
  call: { to: `0x${string}`; data: `0x${string}`; value: bigint; gas: bigint },
  label = 'Set up buyer wallet',
) {
  const payload = encodeSignRequest({
    version: 1,
    chainId: 296,
    signer: owner,
    deadline: BigInt(Math.floor(Date.now() / 1000)) + 60n,
    label,
    calls: [call],
  })
  const signature = createHmac('sha256', secret)
    .update(payload)
    .digest('base64url')
  return { payload, signature }
}
