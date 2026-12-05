import assert from 'node:assert/strict'

import { createTestClient, createWalletClient, http, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

import {
  createVane,
  decodeSignRequest,
  readMarketActivity,
  readPositions,
  submissionFeeds,
  type Vane,
  vaneLocal,
} from '@vane/sdk'

import { connectMcp, type McpConnection } from './connectMcp.ts'
import { reviewSmokeApproval } from './reviewSmokeApproval.ts'
import { type LocalFixture } from './seedLocal.ts'

type Endpoint = Parameters<typeof connectMcp>[0]

const purchaseResult = z.object({
  status: z.literal('confirmed'),
  events: z.array(z.object({ eventName: z.string() })),
})
const approvalResult = z.object({
  status: z.literal('approvalRequired'),
  url: z.url(),
})

/** Exercise signed buyer and pricer actions plus the web owner approval on a disposable chain. */
export async function smokeLocal(parameters: {
  readonly fixture: LocalFixture
  readonly rpcUrl: string
  readonly buyer: Endpoint
  readonly underwriter: Endpoint
  readonly webUrl: string
}): Promise<void> {
  const { fixture, rpcUrl, webUrl } = parameters
  const sdk = createVane({
    network: 'local',
    rpcUrl,
    deployment: fixture.deployment,
    account: fixture.buyer.owner,
    pinReads: false,
  })
  assert(!sdk.mirror && !sdk.links)
  const buyer = await connectMcp(parameters.buyer)
  try {
    const underwriter = await connectMcp(parameters.underwriter)
    try {
      await smokePurchase(sdk, fixture, buyer)
      await smokeApproval({ sdk, fixture, buyer, webUrl })
      await smokeGasFaucet(sdk, webUrl, rpcUrl)
      const test = createTestClient({
        chain: vaneLocal,
        mode: 'anvil',
        transport: http(rpcUrl, { timeout: 2_000, retryCount: 0 }),
      })
      await test.setNextBlockTimestamp({ timestamp: fixture.coverEnd })
      await test.mine({ blocks: 1 })
      purchaseResult.parse(
        await underwriter.call('settle_position', {
          id: '0',
          summary: 'Settle the disposable smoke position.',
        }),
      )
      const position = await sdk.read.position({ id: 0n })
      assert.equal(position.settled, true)
      assert.equal(position.payout, 10_000_000n)
      const activity = await readMarketActivity(sdk.client, { limit: 10 })
      assert.deepEqual(
        activity.map(({ kind }) => kind),
        ['settlement', 'purchase'],
      )
      const wallet = await sdk.read.wallet({
        owner: fixture.buyer.owner.address,
      })
      assert.equal(wallet.balance, 107_000_000n)
      await smokeWeb(webUrl)
      console.log(
        'Local smoke passed: live quote, agent purchase, RPC history and events, short owner approval, ETH faucet, and 10 USDC settlement.',
      )
    } finally {
      await underwriter.close()
    }
  } finally {
    await buyer.close()
  }
}

async function smokePurchase(
  sdk: Vane,
  fixture: LocalFixture,
  buyer: McpConnection,
) {
  const { feed, epoch, vault, wallet } = fixture
  const tools = await buyer.tools()
  assert(tools.includes('buy_cover') && !tools.includes('get_decision_trail'))

  const order = {
    vault,
    index: feed,
    epoch: epoch.toString(),
    strike: (submissionFeeds[0].initialPriceUsdc - 1_000_000n).toString(),
    ceiling: (submissionFeeds[0].initialPriceUsdc + 2_000_000n).toString(),
    units: '10',
    maxPremium: '3000000',
  }
  const quote = await buyer.call('quote_order', { order })
  assert.deepEqual(quote, {
    ok: true,
    premiumUsdc: '3000000',
    maximumPayoutUsdc: '30000000',
  })

  const fromBlock = await sdk.client.publicClient.getBlockNumber()
  const purchase = purchaseResult.parse(
    await buyer.call('buy_cover', {
      orders: [order],
      summary: 'Buy 10 units of the seeded test cover.',
    }),
  )
  assert(
    purchase.events.some(({ eventName }) => eventName === 'CoverPurchased'),
  )
  const { agentPremium } = await sdk.read.wallet({
    owner: fixture.buyer.owner.address,
  })
  assert.equal(agentPremium, 3_000_000n)

  const positions = await readPositions(sdk.client, {
    address: wallet,
    by: 'beneficiary',
    limit: 10,
  })
  assert.equal(positions.length, 1)
  const timeout = AbortSignal.timeout(5_000)
  let observed = false
  const unsubscribe = sdk.events.watch({
    sources: { feeds: [feed], vaults: [vault], wallets: [wallet] },
    fromBlock,
    intervalMs: 100,
    signal: timeout,
    onEvent(event) {
      if (event.eventName === 'CoverPurchased') {
        observed = true
        unsubscribe()
      }
    },
  })
  await unsubscribe.done
  assert(observed, 'RPC watcher did not observe the purchase')
}

async function smokeApproval(parameters: {
  sdk: Vane
  fixture: LocalFixture
  buyer: McpConnection
  webUrl: string
}) {
  const { sdk, fixture, buyer, webUrl } = parameters
  const limits = {
    epochPremiumBudget: '60000000',
    agentAllowance: '20000000',
    maxPremiumRateBps: '2000',
    defaultCoverUnits: '110',
  }
  const { url } = approvalResult.parse(
    await buyer.call('set_limits', { limits }),
  )
  const signer = fixture.buyer.owner.address
  assert.equal(new URL(url).origin, webUrl)
  const page = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Change policy wallet limits/)

  const approved = await reviewSmokeApproval(url, signer)
  assert.equal(approved.status, 200)
  const review = z
    .object({
      chainId: z.literal(vaneLocal.id),
      payload: z.string(),
      checkpoint: z.object({ number: z.string(), hash: z.string() }),
    })
    .parse(await approved.json())
  assert.equal(
    (
      await sdk.client.publicClient.getBlock({
        blockNumber: BigInt(review.checkpoint.number),
      })
    ).hash,
    review.checkpoint.hash,
  )
  assert.equal(
    (await reviewSmokeApproval(url, fixture.underwriter.owner.address)).status,
    400,
  )
  assert.equal(
    (await reviewSmokeApproval(`${webUrl}/sign/${'A'.repeat(22)}`, signer))
      .status,
    404,
  )
  const request = decodeSignRequest(review.payload)
  assert.equal(request.chainId, vaneLocal.id)
  assert.equal(request.signer, signer)
  for (const call of request.calls)
    await sdk.write.send({ call: { ...call, chainId: review.chainId } })
  const wallet = await sdk.read.wallet({ owner: signer })
  assert.equal(wallet.limits.defaultCoverUnits, 110n)
}

async function smokeWeb(webUrl: string) {
  const page = await fetch(webUrl, { signal: AbortSignal.timeout(20_000) })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Local Anvil/)
}

async function smokeGasFaucet(sdk: Vane, webUrl: string, rpcUrl: string) {
  const account = privateKeyToAccount(generatePrivateKey())
  const { address } = account
  const publicClient = sdk.client.publicClient
  const before = await publicClient.getBalance({ address })
  const response = await fetch(`${webUrl}/api/local-dev`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: webUrl },
    body: JSON.stringify({
      action: 'airdrop',
      asset: 'eth',
      address,
      amount: '1',
    }),
    signal: AbortSignal.timeout(15_000),
  })
  assert(response.ok, `The ETH faucet returned ${response.status}`)
  const funded = await publicClient.getBalance({ address })
  assert.equal(funded - before, parseEther('1'))
  const wallet = createWalletClient({
    account,
    chain: vaneLocal,
    transport: http(rpcUrl),
  })
  const hash = await wallet.sendTransaction({ to: address, value: 0n })
  const receipt = await publicClient.waitForTransactionReceipt({ hash })
  assert.equal(receipt.status, 'success')
  assert((await publicClient.getBalance({ address })) < funded)
}
