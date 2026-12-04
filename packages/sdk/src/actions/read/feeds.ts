import { type Address, type ContractFunctionReturnType, getAddress } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError, type VaneErrorType } from '../../errors/VaneError.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

/** Decoded feeds state. */
export type ReadFeedsReturnType = ContractFunctionReturnType<
  typeof abis.lens,
  'view',
  'getFeeds'
>

/** A failed contract read or unavailable relay. */
export type ReadFeedsErrorType = VaneErrorType

/**
 * Read the registered model feeds.
 * @example await readFeeds(client)
 */
export async function readFeeds(
  client: VaneClient,
): Promise<ReadFeedsReturnType> {
  return readAtBlock(client, 'feeds', (selection) =>
    client.publicClient.readContract({
      abi: abis.lens,
      address: client.deployment.lens,
      functionName: 'getFeeds',
      ...selection,
    }),
  )
}

/** Registered price feed and bounded history selection. */
export type ReadIndexParameters = {
  /** Feed address from the market registry. */
  readonly feed: Address
  /** Number of recent observations to return, from 1 to 16. */
  readonly limit: number
}

/** Latest reported price and recent observations. */
export type ReadIndexReturnType = Awaited<
  ReturnType<typeof readFeeds>
>[number] & {
  /** Recent checkpoints, newest first. */
  readonly observations: readonly {
    /** Reported Unix seconds. */
    readonly timestampSec: bigint
    /** USDC base units per million output tokens. */
    readonly priceUsdc: bigint
  }[]
}

/** Unknown feed, invalid page size, or unavailable relay. */
export type ReadIndexErrorType = VaneErrorType

/**
 * Read price history for a registered feed. Reporting is event-driven.
 * @example await readIndex(client, { feed, limit: 4 })
 */
export async function readIndex(
  client: VaneClient,
  parameters: ReadIndexParameters,
): Promise<ReadIndexReturnType> {
  const { feed, limit } = parameters
  const address = getAddress(feed)
  if (!Number.isInteger(limit) || limit < 1 || limit > 16)
    throw new VaneError('Request between 1 and 16 observations.', {
      code: 'invalidObservationLimit',
    })

  const model = (await readFeeds(client)).find(
    (entry) => entry.feed === address,
  )
  if (!model)
    throw new VaneError('This model feed is not registered.', {
      code: 'unknownFeed',
    })

  const observations = await readAtBlock(
    client,
    `index:${address}:${model.observationCount}:${limit}`,
    async (selection) => {
      const checkpoints: ReadIndexReturnType['observations'][number][] = []
      for (
        let offset = 1n;
        offset <= BigInt(limit) && offset <= model.observationCount;
        offset++
      ) {
        const [timestampSec, priceUsdc] =
          await client.publicClient.readContract({
            abi: abis.feed,
            address,
            functionName: 'observations',
            args: [model.observationCount - offset],
            ...selection,
          })
        checkpoints.push({ timestampSec, priceUsdc })
      }
      return checkpoints
    },
  )

  return { ...model, observations }
}
