import { type Address, getAddress, zeroAddress } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { readAtBlock } from '../../utils/readAtBlock.js'
import { type EventSources } from '../../watchEvents.js'

/** Owners whose registered wallets the watcher should follow. */
export type ReadEventSourcesParameters = {
  /** Wallet owner addresses. */
  readonly walletOwners?: readonly Address[]
}

/** Feed, vault, and wallet addresses to follow. */
export type ReadEventSourcesReturnType = EventSources

/** An unavailable registry or relay. */
export type ReadEventSourcesErrorType = VaneErrorType

const walletReadConcurrency = 4

/**
 * Discover feed and vault emitters and resolve wallets for the supplied owners.
 * @example await readEventSources(client, { walletOwners: [owner] })
 */
export async function readEventSources(
  client: VaneClient,
  parameters: ReadEventSourcesParameters,
): Promise<ReadEventSourcesReturnType> {
  const { walletOwners = [] } = parameters
  const owners = walletOwners.map((owner) => getAddress(owner))
  const { publicClient, deployment } = client

  return readAtBlock(
    client,
    `sources:${owners.join(',')}`,
    async (selection) => {
      const [feeds, vaults] = await Promise.all([
        publicClient.readContract({
          abi: abis.market,
          address: deployment.market,
          functionName: 'feeds',
          ...selection,
        }),
        publicClient.readContract({
          abi: abis.market,
          address: deployment.market,
          functionName: 'vaults',
          ...selection,
        }),
      ])

      const wallets: Address[] = []
      for (
        let offset = 0;
        offset < owners.length;
        offset += walletReadConcurrency
      ) {
        const batch = owners.slice(offset, offset + walletReadConcurrency)
        const addresses = await Promise.all(
          batch.map((owner) =>
            publicClient.readContract({
              abi: abis.factory,
              address: deployment.factory,
              functionName: 'walletOf',
              args: [owner],
              ...selection,
            }),
          ),
        )
        wallets.push(...addresses.filter((wallet) => wallet !== zeroAddress))
      }

      return { feeds, vaults, wallets }
    },
  )
}
