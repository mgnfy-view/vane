import { isAddressEqual, zeroAddress } from 'viem'

import { readMarketAgents, type Vane } from '@vane/sdk'

const discoveryCache = new WeakMap<
  Vane,
  { expires: number; pending: Promise<string[]> }
>()

/** Share the creation scan and current Lens assignments across Home and Activity. */
export function discoverMarketDelegates(sdk: Vane): Promise<string[]> {
  const cached = discoveryCache.get(sdk)
  if (cached && cached.expires > Date.now()) return cached.pending
  const signal = AbortSignal.timeout(8_000)
  const pending = Promise.race([
    readDelegates(sdk, signal),
    new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      }),
    ),
  ])
  discoveryCache.set(sdk, { expires: Date.now() + 60_000, pending })
  void pending.catch(() => {
    if (discoveryCache.get(sdk)?.pending === pending) discoveryCache.delete(sdk)
  })
  return pending
}

async function readDelegates(sdk: Vane, signal: AbortSignal) {
  const accounts = await readMarketAgents(sdk.client, { limit: 40, signal })
  const delegates = await Promise.allSettled(
    accounts.map(async ({ owner, account, role }) => {
      if (role === 'buyer') {
        const { wallet, agent } = await sdk.read.wallet({ owner })
        return isAddressEqual(wallet, account) ? agent : undefined
      }
      const { vault, pricer } = await sdk.read.vault({ owner })
      return isAddressEqual(vault, account) ? pricer : undefined
    }),
  )
  return delegates.flatMap((result) =>
    result.status === 'fulfilled' &&
    result.value &&
    result.value !== zeroAddress
      ? [result.value]
      : [],
  )
}
