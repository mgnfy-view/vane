import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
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
  const origin = new URL(mcpUrl).origin
  const metadata = await fetch(
    `${origin}/.well-known/oauth-protected-resource/mcp`,
  )
  assert.equal(metadata.status, 200)
  assert.equal((await metadata.json()).resource, mcpUrl)
  assert.equal((await fetch(mcpUrl, { method: 'POST' })).status, 401)

  const clientId = z.object({ client_id: z.string() }).parse(
    await jsonRequest(`${origin}/register`, {
      client_name: 'Vane integration smoke',
      token_endpoint_auth_method: 'none',
      redirect_uris: ['http://127.0.0.1:9191/oauth'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  ).client_id

  const accounts = [first, second]
  const clients: McpConnection[] = []
  try {
    for (const account of accounts) {
      const token = await login(
        mcpUrl,
        clientId,
        account,
        account === first ? second : first,
      )
      clients.push(await connectMcp({ url: mcpUrl, token, network: 'local' }))
    }
    const [firstClient, secondClient] = clients
    assert(firstClient && secondClient)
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
    const pricerToken = await login(
      mcpUrl,
      clientId,
      second,
      first,
      'underwriter',
    )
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

async function login(
  resource: string,
  clientId: string,
  account: Account,
  wrong: Account,
  role: 'buyer' | 'underwriter' = 'buyer',
) {
  const origin = new URL(resource).origin
  const redirect = 'http://127.0.0.1:9191/oauth'
  const state = randomUUID()
  const verifier = randomBytes(32).toString('base64url')
  const url = new URL('/authorize', origin)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    resource,
    state,
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    scope: 'vane',
  }).toString()
  const consent = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  })
  assert.equal(consent.status, 303, await consent.text())
  const location = consent.headers.get('location')
  assert(location)
  const consentUrl = new URL(location, origin)
  const request = consentUrl.searchParams.get('request')
  assert(request)
  const page = await fetch(consentUrl)
  assert.match(await page.text(), /Vane integration smoke/)
  const identity = { request, address: account.address, role }
  const { message } = z
    .object({ message: z.string() })
    .parse(await jsonRequest(`${origin}/wallet/challenge`, identity, origin))
  await assert.rejects(
    jsonRequest(
      `${origin}/wallet/approve`,
      {
        ...identity,
        signature: await wrong.signMessage({ message }),
      },
      origin,
    ),
    /403/,
  )
  const proof = {
    ...identity,
    signature: await account.signMessage({ message }),
  }
  const completed = z
    .object({ redirect: z.string() })
    .parse(await jsonRequest(`${origin}/wallet/approve`, proof, origin))
  await assert.rejects(
    jsonRequest(`${origin}/wallet/approve`, proof, origin),
    /403/,
  )
  const callback = new URL(completed.redirect)
  assert.equal(callback.searchParams.get('state'), state)
  const code = callback.searchParams.get('code')
  assert(code)
  const exchange = (codeVerifier: string) =>
    fetch(`${origin}/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirect,
        resource,
      }),
      signal: AbortSignal.timeout(10_000),
    })
  assert.equal(
    (await exchange(randomBytes(32).toString('base64url'))).status,
    400,
  )
  const response = await exchange(verifier)
  assert.equal(response.status, 200)
  const tokens = z.object({
    access_token: z.string(),
    refresh_token: z.string(),
  })
  const token = tokens.parse(await response.json())
  assert.equal((await exchange(verifier)).status, 400)
  const refresh = () =>
    fetch(`${origin}/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: token.refresh_token,
        resource,
      }),
      signal: AbortSignal.timeout(10_000),
    })
  const rotated = await refresh()
  assert.equal(rotated.status, 200)
  const fresh = tokens.parse(await rotated.json())
  assert.equal((await refresh()).status, 400)
  assert.equal(
    (
      await fetch(resource, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(10_000),
      })
    ).status,
    401,
  )
  return fresh.access_token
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
