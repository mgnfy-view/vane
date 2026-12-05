import assert from 'node:assert/strict'

import {
  type Address,
  createTestClient,
  http,
  parseEther,
  parseUnits,
  zeroAddress,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

import {
  createVane,
  type DeploymentManifest,
  submissionFeeds,
  vaneLocal,
} from '@vane/sdk'

import { seedForkUsdc } from './seedForkUsdc.ts'

/** Seed a funded buyer, an underwriting vault, and an offer for a local smoke check. */
export async function seedLocal(parameters: {
  readonly deployment: DeploymentManifest
  readonly rpcUrl: string
}): Promise<LocalFixture> {
  const { deployment, rpcUrl } = parameters
  const feed = deployment.feeds?.[0]
  assert(feed, 'The local smoke requires a baseline feed.')
  const test = createTestClient({
    chain: vaneLocal,
    transport: http(rpcUrl, { timeout: 15_000, retryCount: 0 }),
    mode: 'anvil',
  })
  const buyer = makeRole()
  const underwriter = makeRole()
  for (const role of [buyer, underwriter]) {
    await test.setBalance({
      address: role.owner.address,
      value: parseEther('100'),
    })
    await test.setBalance({
      address: role.agent.address,
      value: parseEther('100'),
    })
  }

  await seedForkUsdc({
    rpcUrl,
    account: buyer.owner,
    balanceUsdc: usdcValue('1000000'),
  })
  await seedForkUsdc({ rpcUrl, account: underwriter.owner })
  const config = {
    network: 'local',
    rpcUrl,
    deployment,
    pinReads: false,
  } as const
  const buyerSdk = createVane({ ...config, account: buyer.owner })
  const underwriterSdk = createVane({ ...config, account: underwriter.owner })

  const { epoch, coverStart, coverEnd } = await buyerSdk.read.epoch()
  const expirySec = coverEnd + 3_600n
  await buyerSdk.write.createWallet({
    agent: buyer.agent.address,
    expirySec,
    limits: {
      epochPremiumBudget: usdcValue('50'),
      agentAllowance: usdcValue('20'),
      maxPremiumRateBps: 2000n,
      defaultCoverUnits: 100n,
    },
    caps: [],
  })
  await underwriterSdk.write.createVault({
    pricer: underwriter.agent.address,
    expirySec,
  })

  const { wallet } = await buyerSdk.read.wallet({ owner: buyer.owner.address })
  const { vault } = await underwriterSdk.read.vault({
    owner: underwriter.owner.address,
  })
  assert.notEqual(wallet, zeroAddress)
  assert.notEqual(vault, zeroAddress)
  await buyerSdk.write.transferUsdc({
    recipient: wallet,
    amountUsdc: usdcValue('100'),
  })
  await buyerSdk.write.transferUsdc({
    recipient: vault,
    amountUsdc: usdcValue('1000'),
  })
  await underwriterSdk.write.setRiskLimits({
    vault,
    feed,
    limits: {
      maxExposure: usdcValue('1000'),
      minPremiumRateBps: 500n,
      maxIndexMoveBps: 1500n,
    },
  })
  await createVane({ ...config, account: underwriter.agent }).write.postPrice({
    vault,
    epoch,
    feed,
    strikeUsdc: submissionFeeds[0].initialPriceUsdc - usdcValue('1'),
    ceilingUsdc: submissionFeeds[0].initialPriceUsdc + usdcValue('2'),
    premiumUsdc: usdcValue('0.3'),
    expirySec: coverStart,
  })
  return {
    deployment,
    buyer,
    underwriter,
    feed,
    vault,
    wallet,
    epoch,
    coverEnd,
  }
}

/** Disposable owner and agent credentials generated for this run. */
export type LocalRole = ReturnType<typeof makeRole>

/** Addresses, epoch, and accounts needed by the local smoke checks. */
export type LocalFixture = {
  readonly deployment: DeploymentManifest
  readonly buyer: LocalRole
  readonly underwriter: LocalRole
  readonly feed: Address
  readonly vault: Address
  readonly wallet: Address
  readonly epoch: bigint
  readonly coverEnd: bigint
}

function makeRole() {
  const agentKey = generatePrivateKey()
  return {
    agentKey,
    owner: privateKeyToAccount(generatePrivateKey()),
    agent: privateKeyToAccount(agentKey),
  }
}

function usdcValue(value: string) {
  return parseUnits(value, 6)
}
