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

export type ReadFeedHistoryParameters = {
  readonly feed: Address
  readonly fromSec: bigint
}
export type ReadFeedHistoryReturnType = ReadIndexReturnType['observations']
export type ReadFeedHistoryErrorType = ReadIndexErrorType

/** Read time-bounded checkpoints, including the carried price at the left edge. */
export async function readFeedHistory(
  client: VaneClient,
  parameters: ReadFeedHistoryParameters,
): Promise<ReadFeedHistoryReturnType> {
  const { feed, fromSec } = parameters
  return readAtBlock(
    client,
    `history:${feed}:${fromSec}`,
    async (selection) => {
      const { publicClient } = client
      const target = {
        abi: abis.feed,
        address: getAddress(feed),
        ...selection,
      } as const
      const [count, block] = await Promise.all([
        publicClient.readContract({
          ...target,
          functionName: 'observationCount',
        }),
        publicClient.getBlock(selection),
      ])
      const observation = async (index: bigint) => {
        const [timestampSec, priceUsdc] = await publicClient.readContract({
          ...target,
          functionName: 'observations',
          args: [index],
        })
        return { timestampSec, priceUsdc }
      }
      let low = 0n
      let high = count - 1n
      while (low < high) {
        const middle = (low + high + 1n) / 2n
        const point = await observation(middle)
        if (point.timestampSec <= fromSec) low = middle
        else high = middle - 1n
      }
      const first = await observation(low)
      const points = [first]
      if (first.timestampSec < fromSec)
        points[0] = { ...first, timestampSec: fromSec }
      for (let offset = low + 1n; offset < count; offset += 8n) {
        const batch = Array.from(
          { length: Number(count - offset < 8n ? count - offset : 8n) },
          (_, index) => observation(offset + BigInt(index)),
        )
        points.push(...(await Promise.all(batch)))
      }
      const last = points.at(-1)
      if (last && block.timestamp > last.timestampSec)
        points.push({
          timestampSec: block.timestamp,
          priceUsdc: last.priceUsdc,
        })
      return points
    },
  )
}
