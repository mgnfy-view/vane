import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  type Abi,
  type Address,
  createPublicClient,
  createTestClient,
  createWalletClient,
  type Hex,
  http,
  parseEther,
  parseUnits,
  zeroAddress,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

import {
  abis,
  createVane,
  type DeploymentManifest,
  vaneLocal,
  verifyDeployment,
} from '@vane/sdk'

import { hederaFork } from './hederaFork.ts'
import { seedForkUsdc } from './seedForkUsdc.ts'

/** Deploy a fresh protocol and seed funded buyer and underwriting roles on Anvil. */
export async function seedLocal(parameters: {
  readonly contracts: string
  readonly rpcUrl: string
}): Promise<LocalFixture> {
  const { contracts, rpcUrl } = parameters
  const transport = http(rpcUrl, {
    timeout: 15_000,
    retryCount: 0,
  })
  const relay = createPublicClient({ chain: vaneLocal, transport })
  assert.equal(await relay.getChainId(), vaneLocal.id)

  const test = createTestClient({ chain: vaneLocal, transport, mode: 'anvil' })
  // The historical block time precedes current browser approval deadlines.
  const nowSec = BigInt(Math.floor(Date.now() / 1_000))
  await test.setNextBlockTimestamp({ timestamp: nowSec })
  await test.mine({ blocks: 1 })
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

  const deployer = createWalletClient({
    chain: vaneLocal,
    transport,
    account: buyer.owner,
  })
  const deploy = async (name: string, args: readonly unknown[] = []) => {
    const { abi, bytecode } = await artifact(contracts, name)
    const hash = await deployer.deployContract({
      abi,
      bytecode: bytecode.object,
      args,
    })
    const receipt = await relay.waitForTransactionReceipt({
      hash,
      timeout: 15_000,
    })
    assert.equal(receipt.status, 'success', `${name} deployment reverted`)
    assert(receipt.contractAddress)
    return receipt.contractAddress
  }

  const usdc = hederaFork.usdc
  const symbol = await relay.readContract({
    address: usdc,
    abi: abis.usdc,
    functionName: 'symbol',
  })
  assert.equal(symbol, 'USDC')
  await seedForkUsdc({
    rpcUrl,
    account: buyer.owner,
    balanceUsdc: usdcValue('1000000'),
  })
  await seedForkUsdc({ rpcUrl, account: underwriter.owner })
  const seededAtSec = (await relay.getBlock()).timestamp
  const market = await deploy('VaneMarket', [
    usdc,
    {
      firstSaleStart: seededAtSec - 1n,
      saleDuration: 86_400n,
      coverDuration: 604_800n,
      settlementDuration: 86_400n,
    },
  ])
  const factory = await deploy('VaneWalletFactory', [market])
  const feed = await deploy('VaneFeed', [
    buyer.owner.address,
    buyer.owner.address,
    usdcValue('3'),
    usdc,
    {
      provider: 'Vane local',
      modelId: 'local-compute',
      pricingUrl: 'https://example.com/local-compute',
    },
  ])
  const { request } = await relay.simulateContract({
    account: buyer.owner,
    address: market,
    abi: abis.market,
    functionName: 'addFeed',
    args: [feed],
  })
  const hash = await deployer.writeContract(request)
  assert.equal(
    (await relay.waitForTransactionReceipt({ hash, timeout: 15_000 })).status,
    'success',
  )

  const lens = await deploy('VaneLens', [market, factory])
  const deployment = {
    environment: 'local',
    chainId: vaneLocal.id,
    usdc,
    market,
    factory,
    lens,
    feeds: [feed],
  } as const
  const config = {
    network: 'local',
    rpcUrl,
    deployment,
    pinReads: false,
  } as const
  const buyerSdk = createVane({ ...config, account: buyer.owner })
  const underwriterSdk = createVane({ ...config, account: underwriter.owner })
  await verifyDeployment(buyerSdk.client)

  const { epoch, coverStart, coverEnd } = await buyerSdk.read.epoch()
  const expirySec = seededAtSec + 2_592_000n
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
    strikeUsdc: usdcValue('2'),
    ceilingUsdc: usdcValue('5'),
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

/** Addresses, epoch, and accounts needed by the local services and smoke. */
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
  const ownerKey = generatePrivateKey()
  const agentKey = generatePrivateKey()
  return {
    ownerKey,
    agentKey,
    owner: privateKeyToAccount(ownerKey),
    agent: privateKeyToAccount(agentKey),
  }
}

async function artifact(
  contracts: string,
  name: string,
): Promise<{
  abi: Abi
  bytecode: { object: Hex }
}> {
  return JSON.parse(
    await readFile(
      join(contracts, 'out', `${name}.sol`, `${name}.json`),
      'utf8',
    ),
  )
}

function usdcValue(value: string) {
  return parseUnits(value, 6)
}
