import {
  type Address,
  createTestClient,
  createWalletClient,
  getAddress,
  http,
  isAddress,
  parseEther,
  zeroAddress,
} from 'viem'

import { abis, createVane, type Vane, VaneError, vaneLocal } from '@vane/sdk'

import { webRuntime } from './webRuntime'

/** Loopback Anvil and the disposable feed reporter configured by the local runner. */
export type LocalDevAccess = {
  readonly rpcUrl: string
  readonly sdk: Vane
  readonly reporter: Address
}

/** Resolve the local runner's server-side tools without accepting a client-supplied RPC. */
export async function localDevAccess(
  request: Request,
): Promise<LocalDevAccess | undefined> {
  const reporter = process.env.VANE_LOCAL_DEV_REPORTER
  if (
    process.env.VANE_ENV !== 'local' ||
    !reporter ||
    !isAddress(reporter) ||
    reporter === zeroAddress
  )
    return undefined

  const url = new URL(request.url)
  // Next can normalize request.url to localhost while the browser uses 127.0.0.1.
  const host = request.headers.get('host')
  const browserUrl = host ? URL.parse(`http://${host}`) : url
  const origin = request.headers.get('origin')
  const fetchSite = request.headers.get('sec-fetch-site')
  if (
    !isLoopbackHttp(url) ||
    !browserUrl ||
    !isLoopbackHttp(browserUrl) ||
    (host &&
      (browserUrl.pathname !== '/' || browserUrl.search || browserUrl.hash)) ||
    (origin && origin !== browserUrl.origin) ||
    (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
  )
    return undefined

  const runtime = await webRuntime()
  if (
    runtime.status !== 'ready' ||
    !runtime.localRpcUrl ||
    !isLoopbackHttp(new URL(runtime.localRpcUrl))
  )
    return undefined

  const { publicClient } = runtime.sdk.client
  const [chainId, version] = await Promise.all([
    publicClient.getChainId(),
    publicClient.request({ method: 'web3_clientVersion' }),
  ])
  if (chainId !== vaneLocal.id || !/^anvil\//iu.test(version))
    throw new VaneError(
      'The local dev tools require the configured Anvil chain.',
      { code: 'wrongChain' },
    )

  return {
    rpcUrl: runtime.localRpcUrl,
    sdk: runtime.sdk,
    reporter: getAddress(reporter),
  }
}

function isLoopbackHttp(url: URL) {
  return (
    url.protocol === 'http:' &&
    ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) &&
    !url.username &&
    !url.password
  )
}

/** Current local epoch and upcoming phase boundaries in Unix seconds. */
export type LocalDevEpoch = {
  readonly timestamp: bigint
  readonly epoch: bigint
  readonly phase: string
  readonly settlementOpen: boolean
  readonly boundaries: {
    readonly sale: bigint
    readonly cover: bigint
    readonly settlement: bigint
  }
}

/** Read the next strictly future boundary of each kind on the market schedule. */
export async function readLocalDevEpoch(sdk: Vane): Promise<LocalDevEpoch> {
  const { publicClient, deployment } = sdk.client
  const market = { address: deployment.market, abi: abis.market } as const
  const [{ timestamp }, epoch, [sale, cover, settlement], duration] =
    await Promise.all([
      publicClient.getBlock(),
      sdk.read.epoch(),
      publicClient.readContract({
        ...market,
        functionName: 'epochTimes',
        args: [0n],
      }),
      publicClient.readContract({ ...market, functionName: 'coverDuration' }),
    ])
  return {
    timestamp,
    epoch: epoch.epoch,
    phase: ['Funding', 'Sale', 'Cover'][epoch.phase] ?? 'Unknown',
    settlementOpen: epoch.settlementOpen,
    boundaries: {
      sale: nextBoundary(sale, duration, timestamp),
      cover: nextBoundary(cover, duration, timestamp),
      settlement: nextBoundary(settlement, duration, timestamp),
    },
  }
}

function nextBoundary(first: bigint, period: bigint, now: bigint): bigint {
  return first > now ? first : first + ((now - first) / period + 1n) * period
}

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
