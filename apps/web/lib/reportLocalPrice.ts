import {
  type Address,
  createTestClient,
  createWalletClient,
  http,
  parseEther,
} from 'viem'

import { abis, createVane, VaneError, vaneLocal } from '@vane/sdk'

import { type LocalDevAccess } from './localDevAccess'

/** Publish a price through the local reporter using an Anvil-only impersonated transaction. */
export async function reportLocalPrice(
  access: LocalDevAccess,
  parameters: { readonly feed: Address; readonly priceUsdc: bigint },
): Promise<void> {
  const { rpcUrl, reporter, sdk } = access
  const { feed, priceUsdc } = parameters
  const { publicClient, deployment } = sdk.client
  const feedContract = { address: feed, abi: abis.feed } as const
  const registered = await publicClient.readContract({
    address: deployment.market,
    abi: abis.market,
    functionName: 'isFeed',
    args: [feed],
  })
  if (!registered)
    throw new VaneError('Select a registered model feed.', {
      code: 'unknownFeed',
    })

  const [authorized, observationCount, balance] = await Promise.all([
    publicClient.readContract({
      ...feedContract,
      functionName: 'isReporter',
      args: [reporter],
    }),
    publicClient.readContract({
      ...feedContract,
      functionName: 'observationCount',
    }),
    publicClient.getBalance({ address: reporter }),
  ])
  if (!authorized)
    throw new VaneError(
      'The local reporter is no longer authorized for this feed.',
      { code: 'unauthorizedReporter' },
    )

  const transport = http(rpcUrl, {
    timeout: 10_000,
    retryCount: 0,
    fetchOptions: { redirect: 'error' },
  })
  const test = createTestClient({ chain: vaneLocal, mode: 'anvil', transport })
  const walletClient = createWalletClient({
    account: reporter,
    chain: vaneLocal,
    transport,
  })
  const writer = createVane({
    network: 'local',
    deployment,
    rpcUrl,
    walletClient,
  })
  const [[lastObservation], { timestamp }] = await Promise.all([
    publicClient.readContract({
      ...feedContract,
      functionName: 'observations',
      args: [observationCount - 1n],
    }),
    publicClient.getBlock(),
  ])
  if (timestamp <= lastObservation) {
    // SDK simulation runs at the current timestamp, and reports require a new second.
    await test.setNextBlockTimestamp({ timestamp: lastObservation + 1n })
    await test.mine({ blocks: 1 })
  }

  await test.impersonateAccount({ address: reporter })
  try {
    await test.setBalance({
      address: reporter,
      value: balance + parseEther('1'),
    })
    await writer.write.reportPrice({ feed, priceUsdc })
  } finally {
    try {
      await test.setBalance({ address: reporter, value: balance })
    } finally {
      await test.stopImpersonatingAccount({ address: reporter })
    }
  }
}
