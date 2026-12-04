import { type Address, getAddress, isAddress, zeroAddress } from 'viem'

import { type Vane, VaneError, vaneLocal } from '@vane/sdk'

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
    runtime.sdk.client.network !== 'local' ||
    runtime.sdk.client.chain.id !== vaneLocal.id ||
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
