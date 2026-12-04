import {
  type Address,
  decodeFunctionData,
  isAddress,
  type PublicClient,
  zeroAddress,
} from 'viem'

import { abis } from './constants/abis.js'
import { type Deployment } from './deploymentFor.js'
import { type SignRequest } from './signRequest.js'
import { type Call } from './types.js'

/** ABI family at a recognized target. */
export type Target = keyof typeof abis
/** Request context required to authorize a delegate funding call. */
export type TargetContext = {
  /** Exact transfer being described or checked. */
  readonly call: Call
  /** Same sign request identifying the owner and funding call. */
  readonly request: SignRequest
}

const equal = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase()

/** Lookup methods scoped to this deployment. */
export type Targets = {
  /** Resolve the target’s ABI family when recognized. */
  readonly target: (address: Address) => Promise<Target | undefined>
  /** Check the target or authorize a context-bound delegate transfer. */
  readonly isKnownTarget: (
    address: Address,
    context?: TargetContext,
  ) => Promise<boolean>
}

/** Resolve registered Vane destinations and context-bound native transfers. */
export function makeTargets(
  client: PublicClient,
  deployment: Deployment,
): Targets {
  async function target(address: Address): Promise<Target | undefined> {
    if (!isAddress(address) || address === zeroAddress) return undefined
    for (const key of ['market', 'factory', 'lens', 'usdc'] as const) {
      if (equal(address, deployment[key])) return key
    }
    if (deployment.feeds?.some((feed) => equal(feed, address))) return 'feed'
    const readFlag = (functionName: 'isVault' | 'isFeed') =>
      client.readContract({
        abi: abis.market,
        address: deployment.market,
        functionName,
        args: [address],
      })
    const isWallet = async () => {
      const owner = await client.readContract({
        abi: abis.wallet,
        address,
        functionName: 'owner',
      })
      const wallet = await client.readContract({
        abi: abis.factory,
        address: deployment.factory,
        functionName: 'walletOf',
        args: [owner],
      })
      return equal(wallet, address)
    }
    const checks = await Promise.allSettled([
      readFlag('isVault'),
      readFlag('isFeed'),
      isWallet(),
    ])
    return (['vault', 'feed', 'wallet'] as const).find((_, index) => {
      const check = checks[index]
      return check?.status === 'fulfilled' && check.value
    })
  }

  async function activeDelegate(
    address: Address,
    owner: Address,
  ): Promise<boolean> {
    const block = await client
      .getBlock({ blockTag: 'latest' })
      .catch(() => undefined)
    if (!block) return false

    const lens = {
      address: deployment.lens,
      abi: abis.lens,
      args: [owner] as const,
      blockNumber: block.number,
    }
    const [wallet, vault] = await Promise.allSettled([
      client.readContract({ ...lens, functionName: 'getWallet' }),
      client.readContract({ ...lens, functionName: 'getVault' }),
    ])
    return (
      (wallet.status === 'fulfilled' &&
        equal(wallet.value.agent, address) &&
        wallet.value.agentExpiry > block.timestamp) ||
      (vault.status === 'fulfilled' &&
        equal(vault.value.pricer, address) &&
        vault.value.pricerExpiry > block.timestamp)
    )
  }

  async function namedDelegate(
    address: Address,
    context?: TargetContext,
  ): Promise<boolean> {
    if (
      !isAddress(address) ||
      address === zeroAddress ||
      !context ||
      context.request.chainId !== client.chain?.id
    )
      return false
    const { call, request } = context
    if (!equal(address, call.to) || call.data !== '0x' || call.value <= 0n)
      return false
    const inRequest = request.calls.some(
      (item) =>
        equal(item.to, call.to) &&
        item.data === call.data &&
        item.value === call.value &&
        item.gas === call.gas,
    )
    if (!inRequest) return false
    if (request.calls.length === 1)
      return activeDelegate(address, request.signer)
    for (const item of request.calls) {
      if (item.value !== 0n || item.data === '0x') continue
      try {
        if (equal(item.to, deployment.factory)) {
          const decoded = decodeFunctionData({
            abi: abis.factory,
            data: item.data,
          })
          if (
            decoded.functionName === 'createWallet' &&
            equal(decoded.args[0], address)
          )
            return true
        } else if (equal(item.to, deployment.market)) {
          const decoded = decodeFunctionData({
            abi: abis.market,
            data: item.data,
          })
          if (
            decoded.functionName === 'createVault' &&
            equal(decoded.args[0], address)
          )
            return true
        } else {
          // The selector alone says nothing about who controls the destination.
          const decoded = decodeFunctionData({
            abi: [...abis.wallet, ...abis.vault],
            data: item.data,
          })
          if (
            decoded.functionName !== 'setAgent' &&
            decoded.functionName !== 'setPricer'
          )
            continue
          if (!equal(decoded.args[0], address)) continue
          const [expected, owner] =
            decoded.functionName === 'setAgent'
              ? ([
                  'wallet',
                  await client.readContract({
                    abi: abis.factory,
                    address: deployment.factory,
                    functionName: 'walletOf',
                    args: [request.signer],
                  }),
                ] as const)
              : ([
                  'vault',
                  await client.readContract({
                    abi: abis.market,
                    address: deployment.market,
                    functionName: 'vaultOf',
                    args: [request.signer],
                  }),
                ] as const)
          if (equal(item.to, owner) && (await target(item.to)) === expected)
            return true
        }
      } catch {
        // A malformed or unavailable call cannot authorize a native transfer.
      }
    }
    return false
  }

  return {
    target,
    isKnownTarget: async (address: Address, context?: TargetContext) =>
      Boolean(await target(address)) || (await namedDelegate(address, context)),
  }
}
