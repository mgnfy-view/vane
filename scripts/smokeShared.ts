import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'

import {
  type Address,
  createTestClient,
  type Hex,
  http,
  zeroAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

import { verifyApprovalPayload } from '@vane/mcp/approval'
import { createVane, type Vane, vaneLocal } from '@vane/sdk'

import { connectMcp, type McpConnection } from './connectMcp.ts'
import { connectSmokeOAuth } from './connectSmokeOAuth.ts'
import { type LocalFixture } from './seedLocal.ts'

type Account = ReturnType<typeof privateKeyToAccount>
type Credentials = { readonly address: Address; readonly privateKey: Hex }
const limits = {
  epochPremiumBudget: '50000000',
  agentAllowance: '20000000',
  maxPremiumRateBps: '2000',
  defaultCoverUnits: '100',
}

/** Exercise shared OAuth onboarding, tenant isolation, and retries on disposable Postgres and Anvil. */
export async function smokeShared(parameters: {
  readonly mcpUrl: string
  readonly fixture: LocalFixture
  readonly rpcUrl: string
  readonly secret: string
  readonly users: readonly Credentials[]
}): Promise<void> {
  const { mcpUrl, fixture, rpcUrl, secret, users } = parameters
  const [first, second] = users.map(({ privateKey }) =>
    privateKeyToAccount(privateKey),
  )
  assert(first && second)
  const signIn = await connectSmokeOAuth(mcpUrl)

  const accounts = [first, second]
  const clients: McpConnection[] = []
  try {
    for (const account of accounts) {
      const token = await signIn(account, account === first ? second : first)
      clients.push(await connectMcp({ url: mcpUrl, token, network: 'local' }))
    }
    const [firstClient, secondClient] = clients
    assert(firstClient && secondClient)
    const underwriter = await connectMcp({
      url: mcpUrl,
      network: 'local',
      token: await signIn(first, second, 'underwriter'),
    })
    clients.push(underwriter)
    assert.deepEqual(
      (
        (await underwriter.call('get_connection')) as {
          owner: string
          role: string
        }
      ).owner,
      first.address,
    )
    assert((await underwriter.tools()).includes('post_prices'))
    assert(!(await underwriter.tools()).includes('buy_cover'))
    const sdk = (account: Account) =>
      createVane({
        network: 'local',
        deployment: fixture.deployment,
        rpcUrl,
        account,
        pinReads: false,
      })
    const firstSdk = sdk(first)
    const secondSdk = sdk(second)
    const delegates = []
    for (const [connection, ownerSdk, owner] of [
      [firstClient, firstSdk, first.address],
      [secondClient, secondSdk, second.address],
    ] as const) {
      const connectionState = z
        .object({
          owner: z.string(),
          role: z.literal('buyer'),
          delegate: z.string(),
        })
        .parse(await connection.call('get_connection'))
      assert.equal(connectionState.owner, owner)
      delegates.push(connectionState.delegate)
      assert.equal((await ownerSdk.read.wallet({ owner })).wallet, zeroAddress)
      await approve(
        ownerSdk,
        owner,
        secret,
        await connection.call('setup_wallet', {
          limits,
          expirySec: (
            (await ownerSdk.client.publicClient.getBlock()).timestamp + 3600n
          ).toString(),
          valueWeibar: '1000000000000000000',
        }),
      )
      await approve(
        ownerSdk,
        owner,
        secret,
        await connection.call('fund_wallet', { amountUsdc: '25000000' }),
      )
      const wallet = await ownerSdk.read.wallet({ owner })
      assert.equal(wallet.agent, connectionState.delegate)
      assert.equal(wallet.balance, 25_000_000n)
    }
    assert.notEqual(delegates[0], delegates[1])
    assert(!(await firstClient.tools()).includes('post_prices'))

    const input = {
      requestId: randomUUID(),
      orders: [
        {
          vault: fixture.vault,
          index: fixture.feed,
          epoch: fixture.epoch.toString(),
          strike: '2000000',
          ceiling: '5000000',
          units: '10',
          maxPremium: '3000000',
        },
      ],
      summary: 'Buy the fixture quote once.',
    }
    const firstAttempts = await Promise.allSettled([
      firstClient.call('buy_cover', input),
      firstClient.call('buy_cover', input),
    ])
    const confirmed = z.object({
      status: z.literal('confirmed'),
      tx: z.string(),
    })
    const completed = firstAttempts.flatMap((attempt) => {
      const result = confirmed.safeParse(
        attempt.status === 'fulfilled' ? attempt.value : undefined,
      )
      return result.success ? [result.data] : []
    })
    const [purchase] = completed
    assert(purchase, 'Neither concurrent purchase request confirmed.')
    const { tx } = purchase
    assert(completed.every((result) => result.tx === tx))
    for (const result of await Promise.all([
      firstClient.call('buy_cover', input),
      firstClient.call('buy_cover', input),
    ])) {
      assert.deepEqual(result, { tx, status: 'confirmed' })
    }
    await assert.rejects(
      firstClient.call('buy_cover', { ...input, summary: 'Changed intent' }),
      /requestConflict/,
    )
    const other = z
      .object({ tx: z.string() })
      .parse(await secondClient.call('buy_cover', input))
    assert.notEqual(other.tx, tx)
    const firstWallet = await firstSdk.read.wallet({ owner: first.address })
    assert.equal(firstWallet.agentPremium, 3_000_000n)
    assert.equal(
      (await secondSdk.read.wallet({ owner: second.address })).agentPremium,
      3_000_000n,
    )
    await retryPending(secondClient, rpcUrl, input)
    await firstSdk.write.setAgent({
      wallet: firstWallet.wallet,
      agent: zeroAddress,
      expirySec: 0n,
    })
    await assert.rejects(
      firstClient.call('buy_cover', { ...input, requestId: randomUUID() }),
      /delegateInactive/,
    )
    const pricerToken = await signIn(second, first, 'underwriter')
    const pricer = await connectMcp({
      url: mcpUrl,
      token: pricerToken,
      network: 'local',
    })
    clients.push(pricer)
    assert((await pricer.tools()).includes('post_prices'))
    assert(!(await pricer.tools()).includes('buy_cover'))
    const now = (await secondSdk.client.publicClient.getBlock()).timestamp
    await approve(
      secondSdk,
      second.address,
      secret,
      await pricer.call('create_vault', {
        expirySec: (now + 3600n).toString(),
        valueWeibar: '1000000000000000000',
      }),
    )
    await approve(
      secondSdk,
      second.address,
      secret,
      await pricer.call('deposit_capital', {
        amountUsdc: '30000000',
      }),
    )
    await approve(
      secondSdk,
      second.address,
      secret,
      await pricer.call('set_risk_limits', {
        models: [
          {
            feed: fixture.feed,
            limits: {
              maxExposure: '30000000',
              minPremiumRateBps: '500',
              maxIndexMoveBps: '1500',
            },
          },
        ],
      }),
    )
    const quote = await pricer.call('post_prices', {
      epoch: fixture.epoch.toString(),
      requestId: randomUUID(),
      summary: 'Post a shared vault quote.',
      offers: [
        {
          feed: fixture.feed,
          strikeUsdc: '2000000',
          ceilingUsdc: '5000000',
          premiumUsdc: '300000',
          expirySec: (now + 1800n).toString(),
        },
      ],
    })
    z.object({
      status: z.literal('confirmed'),
      confirmed: z.array(z.object({ tx: z.string() })).length(1),
    }).parse(quote)
  } finally {
    await Promise.all(clients.map((client) => client.close()))
  }
  console.log(
    'Shared smoke passed: wallet OAuth, two fresh owners, separate delegates, concurrent and pending purchase retries, revocation, and underwriter vault setup and pricing.',
  )
}

async function retryPending(
  connection: McpConnection,
  rpcUrl: string,
  input: Record<string, unknown>,
) {
  const test = createTestClient({
    chain: vaneLocal,
    mode: 'anvil',
    transport: http(rpcUrl, { timeout: 2000 }),
  })
  await test.setAutomine(false)
  const request = { ...input, requestId: randomUUID() }
  const original = Promise.allSettled([connection.call('buy_cover', request)])
  let hash: Hex | undefined
  try {
    for (let attempt = 0; attempt < 50 && !hash; attempt++) {
      const { pending } = await test.getTxpoolContent()
      hash = Object.values(pending).flatMap((account) =>
        Object.values(account),
      )[0]?.hash
      if (!hash) await setTimeout(100)
    }
    assert(hash, 'The delegate transaction did not reach the Anvil mempool.')
    assert.deepEqual(await connection.call('buy_cover', request), {
      status: 'pending',
      tx: hash,
    })
    await assert.rejects(
      connection.call('buy_cover', { ...request, requestId: randomUUID() }),
      /agentBusy/,
    )
  } finally {
    await test.setAutomine(true)
    await test.mine({ blocks: 1 })
    await original
  }
  assert.deepEqual(await connection.call('buy_cover', request), {
    status: 'confirmed',
    tx: hash,
  })
}

async function jsonRequest(
  url: string,
  body: unknown,
  origin?: string,
): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  assert(response.ok, `${new URL(url).pathname}: ${response.status}`)
  return response.json()
}

async function approve(
  sdk: Vane,
  signer: Address,
  secret: string,
  result: unknown,
) {
  const { url } = z
    .object({ status: z.literal('approvalRequired'), url: z.url() })
    .parse(result)
  const link = new URL(url)
  const payload = link.searchParams.get('payload')
  const signature = link.searchParams.get('signature')
  assert(payload && signature)
  await jsonRequest(`${link.origin}/api/approvals`, {
    payload,
    signature,
    signer,
  })
  const chainId = sdk.client.chain.id
  const request = verifyApprovalPayload({
    payload,
    signature,
    secret,
    signer,
    chainId,
  })
  for (const call of request.calls)
    await sdk.write.send({ call: { ...call, chainId } })
}
