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
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

import {
  abis,
  createVane,
  type DeploymentManifest,
  submissionFeeds,
  vaneLocal,
  verifyDeployment,
} from '@vane/sdk'

import { hederaFork } from './hederaFork.ts'

/** Deploy Vane and four submission model feeds on a fresh Anvil fork. */
export async function deployLocal(parameters: {
  readonly contracts: string
  readonly rpcUrl: string
}): Promise<{
  readonly deployment: DeploymentManifest
  readonly reporter: Address
}> {
  const { contracts, rpcUrl } = parameters
  const transport = http(rpcUrl, { timeout: 15_000, retryCount: 0 })
  const relay = createPublicClient({ chain: vaneLocal, transport })
  assert.equal(await relay.getChainId(), vaneLocal.id)

  const test = createTestClient({ chain: vaneLocal, transport, mode: 'anvil' })
  // Establish a fresh clock before deploying the local market and its feeds.
  const nowSec = BigInt(Math.floor(Date.now() / 1_000))
  await test.setNextBlockTimestamp({ timestamp: nowSec })
  await test.mine({ blocks: 1 })

  const usdc = hederaFork.usdc
  const symbol = await relay.readContract({
    address: usdc,
    abi: abis.usdc,
    functionName: 'symbol',
  })
  assert.equal(symbol, 'USDC')

  const account = privateKeyToAccount(generatePrivateKey())
  const deployer = createWalletClient({ chain: vaneLocal, transport, account })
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

  await test.setBalance({ address: account.address, value: parseEther('100') })
  try {
    const firstSaleStart = nowSec + 600n
    const market = await deploy('VaneMarket', [
      usdc,
      {
        firstSaleStart,
        saleDuration: 604_800n,
        coverDuration: 2_592_000n,
      },
    ])
    const factory = await deploy('VaneWalletFactory', [market])
    const feeds: Address[] = []
    for (const { initialPriceUsdc, ...metadata } of submissionFeeds) {
      const feed = await deploy('VaneFeed', [
        account.address,
        account.address,
        initialPriceUsdc,
        usdc,
        metadata,
      ])
      const { request } = await relay.simulateContract({
        account,
        address: market,
        abi: abis.market,
        functionName: 'addFeed',
        args: [feed],
      })
      const hash = await deployer.writeContract(request)
      assert.equal(
        (await relay.waitForTransactionReceipt({ hash, timeout: 15_000 }))
          .status,
        'success',
      )
      feeds.push(feed)
    }

    const lens = await deploy('VaneLens', [market, factory])
    const deployment = {
      environment: 'local',
      chainId: vaneLocal.id,
      usdc,
      market,
      factory,
      lens,
      feeds,
    } as const
    await verifyDeployment(
      createVane({ network: 'local', rpcUrl, deployment, pinReads: false })
        .client,
    )
    await test.setNextBlockTimestamp({ timestamp: firstSaleStart })
    await test.mine({ blocks: 1 })
    // Anvil can impersonate the reporter using only its address.
    return { deployment, reporter: account.address }
  } finally {
    await test.setBalance({ address: account.address, value: 0n })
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
