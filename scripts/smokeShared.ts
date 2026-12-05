import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'

import {
  type Address,
  createTestClient,
  getAddress,
  type Hex,
  http,
  zeroAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

import {
  buyerDecisionData,
  createVane,
  decodeSignRequest,
  submissionFeeds,
  type Vane,
  vaneLocal,
} from '@vane/sdk'

import { connectMcp, type McpConnection } from './connectMcp.ts'
import { connectSmokeOAuth } from './connectSmokeOAuth.ts'
import { reviewSmokeApproval } from './reviewSmokeApproval.ts'
import { type LocalFixture } from './seedLocal.ts'

type Credentials = { readonly address: Address; readonly privateKey: Hex }

const rationale =
  'The scenarios support the selected coverage. The wallet can absorb the remaining exposure.'
const limits = {
  epochPremiumBudget: '50000000',
  agentAllowance: '20000000',
  maxPremiumRateBps: '2000',
  defaultCoverUnits: '100',
}
const vaultLimits = {
  maxExposure: '150000000',
  minPremiumRateBps: '500',
  maxIndexMoveBps: '1500',
}
const confirmed = z.object({
  status: z.literal('confirmed'),
  tx: z.string().regex(/^0x[\da-f]{64}$/i),
})
const quote = z.object({
  quoteId: z.uuid(),
  expirySec: z.string(),
  limitFit: z.object({ agentAllowance: z.boolean() }),
})
const approval = z.object({
  status: z.literal('approvalRequired'),
  url: z.url(),
  deadlineSec: z.string(),
})
const priceOffer = z.object({
  feed: z.string(),
  strikeUsdc: z.string(),
  ceilingUsdc: z.string(),
  premiumUsdc: z.string(),
  expirySec: z.string(),
})

/** Exercise the shared buyer and seller playbooks against four models on the Anvil stack. */
export async function smokeShared(parameters: {
  readonly mcpUrl: string
  readonly fixture: LocalFixture
  readonly rpcUrl: string
  readonly users: readonly Credentials[]
}): Promise<void> {
  const { mcpUrl, fixture, rpcUrl, users } = parameters
  const [first, second] = users.map(({ privateKey }) =>
    privateKeyToAccount(privateKey),
  )
  const [feedA, feedB, feedC, feedD] =
    fixture.deployment.feeds?.map((feed) => getAddress(feed)) ?? []
  assert(first && second && feedA && feedB && feedC && feedD)
  const feeds = [feedA, feedB, feedC, feedD]
  const priceA = submissionFeeds[0].initialPriceUsdc.toString()
  const priceB = submissionFeeds[1].initialPriceUsdc.toString()
  const priceC = submissionFeeds[2].initialPriceUsdc.toString()
  const priceD = submissionFeeds[3].initialPriceUsdc.toString()
  const signIn = await connectSmokeOAuth(mcpUrl)
  const client = (token: string) =>
    connectMcp({ url: mcpUrl, token, network: 'local' })
  const clients: McpConnection[] = []
  const config = {
    network: 'local',
    deployment: fixture.deployment,
    rpcUrl,
    pinReads: false,
  } as const
  const firstSdk = createVane({ ...config, account: first })
  const secondSdk = createVane({ ...config, account: second })
  const { coverStart, coverEnd } = await firstSdk.read.epoch()
  const epoch = fixture.epoch.toString()
  const transport = http(rpcUrl, { timeout: 5_000 })
  const test = createTestClient({ chain: vaneLocal, mode: 'anvil', transport })

  try {
    const buyer = await client(await signIn(first, second))
    clients.push(buyer)
    const otherBuyer = await client(await signIn(second, first))
    clients.push(otherBuyer)
    const seller = await client(await signIn(first, second, 'underwriter'))
    clients.push(seller)

    await assertPrompt(buyer, 'vane-buyer')
    await assertPrompt(seller, 'vane-seller')
    assert(!(await seller.tools()).includes('buy_cover'))
    assert(!(await buyer.tools()).includes('post_prices'))

    for (const [connection, sdk, owner] of [
      [buyer, firstSdk, first.address],
      [otherBuyer, secondSdk, second.address],
    ] as const) {
      const { delegate } = z
        .object({
          delegate: z.string().transform((value) => getAddress(value)),
        })
        .parse(await connection.call('get_connection'))
      // Read the fresh delegate's fork state before testing status and owner funding.
      await test.setBalance({ address: delegate, value: 0n })
      const status = z
        .object({
          role: z.literal('buyer'),
          managed: z.literal(zeroAddress),
          delegate: z.object({ address: z.string(), ready: z.literal(false) }),
        })
        .parse(await connection.call('get_status'))
      await approve(
        sdk,
        owner,
        await connection.call('setup_wallet', {
          limits,
          expirySec: (coverEnd + 3600n).toString(),
          valueWeibar: '1000000000000000000',
        }),
      )
      await approve(
        sdk,
        owner,
        await connection.call('fund_wallet', { amountUsdc: '25000000' }),
      )
      assert.equal(
        (await sdk.read.wallet({ owner })).agent,
        status.delegate.address,
      )
    }

    const { delegate: pricer } = z
      .object({ delegate: z.string().transform((value) => getAddress(value)) })
      .parse(await seller.call('get_connection'))
    await test.setBalance({ address: pricer, value: 0n })
    z.object({
      role: z.literal('underwriter'),
      managed: z.literal(zeroAddress),
    }).parse(await seller.call('get_status'))
    await approve(
      firstSdk,
      first.address,
      await seller.call('create_vault', {
        expirySec: (coverEnd + 3600n).toString(),
        valueWeibar: '1000000000000000000',
      }),
    )
    await approve(
      firstSdk,
      first.address,
      await seller.call('deposit_capital', { amountUsdc: '300000000' }),
    )
    const saleStatus = z
      .object({
        saleOpen: z.literal(true),
        actions: z.array(z.string()),
      })
      .parse(await seller.call('get_status'))
    assert(saleStatus.actions.includes('withdraw_unlocked'))
    await approve(
      firstSdk,
      first.address,
      await seller.call('withdraw_unlocked', { amountUsdc: '1000000' }),
    )
    assert.equal(
      (await firstSdk.read.vault({ owner: first.address })).availableCapital,
      299_000_000n,
    )
    await approve(
      firstSdk,
      first.address,
      await seller.call('set_risk_limits', {
        models: feeds.map((feed) => ({ feed, limits: vaultLimits })),
      }),
    )
    const { vault } = await firstSdk.read.vault({ owner: first.address })

    await setupIdentity(buyer, firstSdk, first.address)
    await setupIdentity(otherBuyer, secondSdk, second.address)
    await setupIdentity(seller, firstSdk, first.address)
    console.log('Local buyer and seller identities confirmed.')
    await postModel(seller, epoch, feedA, priceA, [
      '25000000',
      '29000000',
      '33000000',
    ])
    await postModel(seller, epoch, feedB, priceB, [
      '49000000',
      '57000000',
      '65000000',
    ])
    await postModel(
      seller,
      epoch,
      feedC,
      priceC,
      ['13000000', '15000000', '17000000'],
      { validitySec: 300 },
    )
    await postModel(seller, epoch, feedD, priceD, [
      '49000000',
      '57000000',
      '65000000',
    ])
    for (const [index, feed] of feeds.entries()) {
      const model = z
        .object({
          modelId: z.string(),
          currentPrice: z.string(),
          pricingUrl: z.url(),
        })
        .parse(await buyer.call('get_index', { feed }))
      assert.equal(model.modelId, submissionFeeds[index]?.modelId)
      assert.equal(
        model.currentPrice,
        submissionFeeds[index]?.initialPriceUsdc.toString(),
      )
      assert.equal(model.pricingUrl, submissionFeeds[index]?.pricingUrl)
    }
    const listed = await buyer.call('get_feeds')
    assert.equal(z.array(z.unknown()).parse(listed).length, 4)

    console.log(
      'Shared playbooks, local identities, and four model feeds verified.',
    )
    const split = await analyze(buyer, epoch, feedA, '4', priceA, 'split')
    assert.equal(new Set(split.orders.map(({ vault }) => vault)).size, 2)
    const firstQuote = await quoteCandidate(buyer, split.candidateId)
    assert.deepEqual(await quoteCandidate(buyer, split.candidateId), firstQuote)
    await assert.rejects(
      otherBuyer.call('buy_cover', { quoteId: firstQuote.quoteId, rationale }),
      /staleQuote/,
    )
    const firstInput = { quoteId: firstQuote.quoteId, rationale }
    const attempts = await Promise.allSettled([
      buyer.call('buy_cover', firstInput),
      buyer.call('buy_cover', firstInput),
    ])
    const receipts = attempts.flatMap((result) => {
      const checked = confirmed.safeParse(
        result.status === 'fulfilled' ? result.value : null,
      )
      return checked.success ? [checked.data] : []
    })
    const [purchase] = receipts
    assert(purchase)
    assert(receipts.every(({ tx }) => tx === purchase.tx))
    assert.deepEqual(
      confirmed.parse(await buyer.call('buy_cover', firstInput)),
      purchase,
    )
    await assert.rejects(
      buyer.call('buy_cover', { ...firstInput, rationale: 'Changed intent' }),
      /requestConflict/,
    )

    const single = await analyze(buyer, epoch, feedB, '2', priceB, 'single')
    const singleQuote = await quoteCandidate(buyer, single.candidateId)
    confirmed.parse(
      await buyer.call('buy_cover', {
        quoteId: singleQuote.quoteId,
        rationale,
      }),
    )

    const skip = await analyze(buyer, epoch, feedC, '2', priceC, 'skip')
    assert.equal(skip.worstScenarioBillUsdc, (BigInt(priceC) * 2n).toString())
    z.object({ audit: z.object({ status: z.literal('recorded') }) }).parse(
      await buyer.call('log_decision', {
        record: {
          kind: 'skip',
          epoch,
          candidateId: skip.candidateId,
          rationale: 'The forecast does not justify the premium.',
        },
      }),
    )

    console.log(
      'Shared single purchase, vault split, duplicate quote, and skip verified.',
    )
    const stale = await quoteCandidate(
      buyer,
      (await analyze(buyer, epoch, feedC, '2', priceC, 'single')).candidateId,
    )
    const beforeRefresh = await currentTime(firstSdk)
    await moveClock(test, beforeRefresh + 185n)
    const renewal = await refreshAll(seller, epoch)
    assert(renewal.some(({ action }) => action === 'renewed'))
    const afterRenewal = await firstSdk.read.board({ epoch: fixture.epoch })
    const renewable = afterRenewal.groups
      .find((group) => group.vault === vault)
      ?.offers.find((row) => row.feed === feedC)
    assert.equal(
      renewable?.premiumPerUnit,
      650_000n,
      `Refreshed premium was ${renewable?.premiumPerUnit}`,
    )
    assert(renewable.validUntil > beforeRefresh + 300n)
    await devAction(mcpUrl, { action: 'price', feed: feedC, price: '13' })
    await assert.rejects(
      buyer.call('buy_cover', { quoteId: stale.quoteId, rationale }),
      /staleQuote/,
    )
    const moved = await refreshAll(seller, epoch)
    assert(moved.some((row) => row.feed === feedC && row.repriceRequired))
    await postModel(
      seller,
      epoch,
      feedC,
      '13000000',
      ['13000000', '15000000', '17000000'],
      { strikeOverridesUsdc: ['6000000'] },
    )

    const vaultState = await firstSdk.read.vault({ owner: first.address })
    const locked = vaultState.feeds.find(({ feed }) => feed === feedA)?.locked
    assert(locked && locked > 0n)
    await approve(
      firstSdk,
      first.address,
      await seller.call('set_risk_limits', {
        models: [
          {
            feed: feedA,
            limits: { ...vaultLimits, maxExposure: locked.toString() },
          },
        ],
      }),
    )
    const paused = await refreshAll(seller, epoch)
    assert(
      paused.some(
        (row) => row.feed === feedA && row.action === 'capacityPause',
      ),
    )

    await approve(
      firstSdk,
      first.address,
      await buyer.call('set_limits', {
        limits: { ...limits, agentAllowance: '0' },
      }),
    )
    console.log(
      'Seller renewal, stale price detection, repricing, and capacity pauses verified.',
    )
    const cutoff = coverStart
    await moveClock(test, cutoff - 30n)
    await postModel(
      seller,
      epoch,
      feedB,
      priceB,
      ['49000000', '57000000', '65000000'],
      { firstOnly: true },
    )
    const overAllowance = await quoteCandidate(
      buyer,
      (await analyze(buyer, epoch, feedA, '5', priceA, 'single')).candidateId,
    )
    assert.equal(
      overAllowance.expirySec,
      cutoff.toString(),
      `Over-allowance quote expiry was ${overAllowance.expirySec}; expected ${cutoff}`,
    )
    assert.equal(
      overAllowance.limitFit.agentAllowance,
      false,
      'The quote should exceed the delegate allowance.',
    )
    const proposal = approval.parse(
      await buyer.call('propose_cover', {
        quoteId: overAllowance.quoteId,
        rationale,
      }),
    )
    assert.equal(
      proposal.deadlineSec,
      cutoff.toString(),
      `Proposal deadline was ${proposal.deadlineSec}; expected ${cutoff}`,
    )
    assert((await reviewSmokeApproval(proposal.url, first.address)).ok)

    const pendingQuote = await quoteCandidate(
      otherBuyer,
      (await analyze(otherBuyer, epoch, feedB, '1', priceB, 'single'))
        .candidateId,
    )
    const cutoffQuote = await quoteCandidate(
      otherBuyer,
      (await analyze(otherBuyer, epoch, feedA, '1', priceA, 'single'))
        .candidateId,
    )
    await retryAtCutoff(otherBuyer, test, pendingQuote.quoteId, cutoff)
    assert.equal(
      (await reviewSmokeApproval(proposal.url, first.address)).ok,
      false,
    )
    await assert.rejects(
      otherBuyer.call('buy_cover', { quoteId: cutoffQuote.quoteId, rationale }),
      /buyerWindowClosed/,
    )
    await assert.rejects(
      buyer.call('propose_cover', {
        quoteId: overAllowance.quoteId,
        rationale,
      }),
      /buyerWindowClosed/,
    )

    console.log('Over-allowance approval and exact sale boundary verified.')
    await devAction(mcpUrl, { action: 'price', feed: feedA, price: '35' })
    await devAction(mcpUrl, { action: 'advance', phase: 'coverEnd' })
    assert.equal(await currentTime(firstSdk), coverEnd)
    confirmed.parse(
      await seller.call('settle_batch', {
        epoch,
        limit: '16',
        summary: rationale,
        requestId: randomUUID(),
      }),
    )
    z.object({ remaining: z.literal('0') }).parse(
      await seller.call('get_settlement', { epoch }),
    )
    const positions = z
      .object({
        outcomes: z.array(z.object({ id: z.string(), settled: z.boolean() })),
      })
      .parse(await buyer.call('get_memory')).outcomes
    for (const { id, settled } of positions) {
      if (settled) continue
      confirmed.parse(
        await buyer.call('settle_cover', {
          id,
          requestId: randomUUID(),
          summary: rationale,
        }),
      )
    }
    const buyerMemory = z
      .object({
        auditStatus: z.literal('ready'),
        decisions: z.array(
          z.object({
            kind: z.string(),
            data: z.unknown().optional(),
          }),
        ),
        outcomes: z.array(
          z.object({
            settled: z.boolean(),
            id: z.string(),
            feed: z.string(),
            payoutUsdc: z.string().optional(),
          }),
        ),
      })
      .parse(await buyer.call('get_memory'))
    const buy = buyerDecisionData.safeParse(
      buyerMemory.decisions.find(({ kind, data }) => kind === 'buy' && data)
        ?.data,
    )
    assert(
      buy.success && buy.data.f.length === 3,
      'Buy decision is missing its forecast',
    )
    const skipRecord = buyerDecisionData.safeParse(
      buyerMemory.decisions.find(({ kind }) => kind === 'skip')?.data,
    )
    assert(
      skipRecord.success && skipRecord.data.c.k === 'skip',
      'Skip decision is missing its analysis',
    )
    const averages = await firstSdk.read.epochAverages({ feed: feedA })
    assert.equal(averages.rows[0]?.saleOpenPriceUsdc, BigInt(priceA))
    assert(averages.rows[0]?.payout && averages.rows[0].payout.amountUsdc > 0n)
    assert(
      buyerMemory.outcomes.some(
        (row) =>
          row.feed === feedA &&
          row.settled &&
          BigInt(row.payoutUsdc ?? '0') > 0n,
      ),
    )
    for (const connection of [buyer, seller]) {
      z.object({ audit: z.object({ status: z.literal('recorded') }) }).parse(
        await connection.call('log_decision', {
          record: {
            kind: 'review',
            epoch,
            rationale:
              'Confirmed payouts reflected the covered average. Keep the feed-specific capacity checks.',
          },
        }),
      )
    }
    const activity = await fetch(new URL('/activity', mcpUrl), {
      signal: AbortSignal.timeout(45_000),
    })
    assert(activity.ok, `Activity returned ${activity.status}`)
    const html = await activity.text()
    for (const label of [
      'Local trail',
      'Post a price',
      'Buy cover',
      'Skip cover',
      'Settle cover',
      'Forecast average price',
    ])
      assert(html.includes(label), `Activity is missing ${label}`)
    const market = await fetch(new URL(`/market?feed=${feedA}`, mcpUrl), {
      signal: AbortSignal.timeout(45_000),
    })
    assert(market.ok, `Market returned ${market.status}`)
    assert(
      (await market.text()).includes('Payouts:'),
      'Market is missing the epoch payout total',
    )
  } finally {
    await Promise.all(clients.map((connection) => connection.close()))
  }
  console.log(
    'Shared Anvil smoke passed for all four model feeds, including local trails, the sale boundary, retries, and settlement.',
  )
}

async function assertPrompt(connection: McpConnection, name: string) {
  const content = await readFile(
    new URL(`../packages/skills/${name}/SKILL.md`, import.meta.url),
    'utf8',
  )
  assert.equal(await connection.prompt(name), content)
  assert.deepEqual(await connection.call('get_playbook'), {
    name,
    text: content,
  })
}

async function setupIdentity(
  connection: McpConnection,
  sdk: Vane,
  owner: Address,
) {
  const ready = z.object({
    status: z.literal('ready'),
    topicId: z.string().startsWith('local:'),
  })
  const setup = await connection.call('setup_agent_identity')
  if (ready.safeParse(setup).success) return
  try {
    await approve(sdk, owner, setup)
  } catch (error) {
    const reason = sdk.explain(error)
    throw new Error(
      `Local registry approval failed (${reason.code}): ${reason.sentence}`,
      { cause: error },
    )
  }
  ready.parse(await connection.call('setup_agent_identity'))
}

function scenarios(priceUsdc: string) {
  return ['3000', '4000', '3000'].map((probabilityBps) => ({
    priceUsdc,
    probabilityBps,
    reason: 'The test holds the average price constant.',
  }))
}

async function analyze(
  connection: McpConnection,
  epoch: string,
  feed: Address,
  expectedUsageUnits: string,
  priceUsdc: string,
  kind: string,
) {
  const result = z
    .object({
      candidates: z.array(
        z.object({
          kind: z.string(),
          candidateId: z.string(),
          orders: z.array(z.object({ vault: z.string() })),
          worstScenarioBillUsdc: z.string(),
        }),
      ),
    })
    .parse(
      await connection.call('analyze_cover', {
        epoch,
        feed,
        expectedUsageUnits,
        scenarios: scenarios(priceUsdc),
      }),
    )
  const candidate = result.candidates.find((row) => row.kind === kind)
  assert(candidate, `Missing ${kind} candidate`)
  return candidate
}

async function quoteCandidate(connection: McpConnection, candidateId: string) {
  return quote.parse(await connection.call('quote_cover', { candidateId }))
}

async function postModel(
  connection: McpConnection,
  epoch: string,
  feed: Address,
  priceUsdc: string,
  strikes: string[],
  {
    strikeOverridesUsdc,
    firstOnly = false,
    validitySec,
  }: {
    strikeOverridesUsdc?: string[]
    firstOnly?: boolean
    validitySec?: number
  } = {},
) {
  const { offers, pricingId } = z
    .object({ offers: z.array(priceOffer), pricingId: z.uuid() })
    .parse(
      await connection.call('price_offers', {
        epoch,
        feed,
        scenarios: scenarios(priceUsdc),
        payoutStdDevMultiplierBps: '12500',
        ...(validitySec === undefined ? {} : { validitySec }),
        ...(strikeOverridesUsdc ? { strikeOverridesUsdc } : {}),
      }),
    )
  assert.deepEqual(
    offers.map(({ strikeUsdc }) => strikeUsdc),
    strikes,
  )
  for (const row of firstOnly ? offers.slice(0, 1) : offers) {
    z.object({ status: z.literal('confirmed') }).parse(
      await connection.call('post_prices', {
        epoch,
        requestId: randomUUID(),
        summary: rationale,
        pricingId,
        offers: [row],
      }),
    )
  }
}

async function refreshAll(connection: McpConnection, epoch: string) {
  const rows = []
  let offset: number | undefined = 0
  while (offset !== undefined) {
    const page = z
      .object({
        status: z.literal('checked'),
        nextOffset: z.number().optional(),
        rows: z.array(
          z.object({
            feed: z.string(),
            action: z.string().optional(),
            repriceRequired: z.boolean(),
          }),
        ),
      })
      .parse(
        await connection.call('refresh_quotes', {
          epoch,
          requestId: randomUUID(),
          rationale,
          offset,
        }),
      )
    rows.push(...page.rows)
    offset = page.nextOffset
  }
  return rows
}

async function retryAtCutoff(
  connection: McpConnection,
  test: ReturnType<typeof createTestClient>,
  quoteId: string,
  cutoff: bigint,
) {
  await test.setAutomine(false)
  const request = { quoteId, rationale }
  const original = Promise.allSettled([connection.call('buy_cover', request)])
  let tx: Hex | undefined
  try {
    for (let attempt = 0; attempt < 50 && !tx; attempt++) {
      const { pending } = await test.getTxpoolContent()
      tx = Object.values(pending).flatMap((account) =>
        Object.values(account),
      )[0]?.hash
      if (!tx) await setTimeout(100)
    }
    assert(tx, 'The delegate transaction did not reach the Anvil mempool.')
    assert.deepEqual(await connection.call('buy_cover', request), {
      status: 'pending',
      tx,
    })
    await moveClock(test, cutoff - 1n)
    await moveClock(test, cutoff)
    const status = z
      .object({ nowSec: z.string(), buyerOpen: z.literal(false) })
      .parse(await connection.call('get_status'))
    assert.equal(
      status.nowSec,
      cutoff.toString(),
      `Cutoff block time was ${status.nowSec}; expected ${cutoff}`,
    )
  } finally {
    await test.setAutomine(true)
    await original
  }
  assert.deepEqual(
    confirmed.parse(await connection.call('buy_cover', request)),
    { status: 'confirmed', tx },
  )
}

async function moveClock(
  test: ReturnType<typeof createTestClient>,
  timestamp: bigint,
) {
  await test.setNextBlockTimestamp({ timestamp })
  await test.mine({ blocks: 1 })
}

async function currentTime(sdk: Vane) {
  return (await sdk.client.publicClient.getBlock()).timestamp
}

async function devAction(
  mcpUrl: string,
  action:
    | { action: 'price'; feed: Address; price: string }
    | { action: 'advance'; phase: 'coverEnd' },
) {
  const response = await fetch(new URL('/api/local-dev', mcpUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
    signal: AbortSignal.timeout(25_000),
  })
  assert(
    response.ok,
    `Local Dev tools action ${action.action} returned ${response.status}`,
  )
}

async function approve(sdk: Vane, signer: Address, result: unknown) {
  const { url } = approval.parse(result)
  const reviewed = await reviewSmokeApproval(url, signer)
  assert(reviewed.ok, `Approval review returned ${reviewed.status}`)
  const { payload } = z
    .object({ payload: z.string() })
    .parse(await reviewed.json())
  const chainId = sdk.client.chain.id
  const request = decodeSignRequest(payload)
  assert.equal(request.chainId, chainId)
  assert.equal(request.signer, signer)
  for (const call of request.calls)
    await sdk.write.send({ call: { ...call, chainId } })
}
