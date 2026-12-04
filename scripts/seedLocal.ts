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

/** Deploy a fresh protocol and seed funded buyer and underwriting roles on Anvil. */
export async function seedLocal(parameters: {
  readonly contracts: string
  readonly rpcUrl: string
}): Promise<LocalFixture> {
  const { contracts, rpcUrl } = parameters
  const transport = http(rpcUrl, { timeout: 2_000, retryCount: 0 })
  const relay = createPublicClient({ chain: vaneLocal, transport })
  assert.equal(await relay.getChainId(), vaneLocal.id)

  const test = createTestClient({ chain: vaneLocal, transport, mode: 'anvil' })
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
  const deploy = async (
    name: string,
    args: readonly unknown[] = [],
    file = name,
  ) => {
    const { abi, bytecode } = await artifact(contracts, name, file)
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

  // Wallets and vaults execute the normal HTS call against a fixture on this chain.
  const { deployedBytecode } = await artifact(
    contracts,
    'LocalHts',
    'LocalFixtures',
  )
  await test.setCode({
    address: '0x0000000000000000000000000000000000000167',
    bytecode: deployedBytecode.object,
  })

  const usdc = await deploy('LocalUsdc', [], 'LocalFixtures')
  const nowSec = (await relay.getBlock()).timestamp
  const market = await deploy('VaneMarket', [
    usdc,
    {
      firstSaleStart: nowSec - 1n,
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
  const expirySec = nowSec + 2_592_000n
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
  file: string,
): Promise<{
  abi: Abi
  bytecode: { object: Hex }
  deployedBytecode: { object: Hex }
}> {
  return JSON.parse(
    await readFile(
      join(contracts, 'out', `${file}.sol`, `${name}.json`),
      'utf8',
    ),
  )
}

function usdcValue(value: string) {
  return parseUnits(value, 6)
}
