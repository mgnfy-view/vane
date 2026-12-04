import { type Address, decodeEventLog, type Hash } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError, type VaneErrorType } from '../../errors/VaneError.js'
import { readRpcLogs } from '../../utils/readRpcLogs.js'

/** Options for the recent market activity feed. */
export type ReadMarketActivityParameters = {
  /** Maximum number of purchase and settlement events, between 1 and 40. */
  readonly limit: number
}

type ActivityDetails =
  | {
      readonly kind: 'purchase'
      readonly beneficiary: Address
      readonly vault: Address
      readonly epoch: bigint
      readonly premiumUsdc: bigint
      readonly maximumPayoutUsdc: bigint
    }
  | {
      readonly kind: 'settlement'
      readonly payoutUsdc: bigint
    }

/** A purchase or settlement, newest first. */
export type ReadMarketActivityReturnType = readonly (ActivityDetails & {
  /** Global position ID. */
  readonly positionId: bigint
  /** EVM transaction hash. */
  readonly tx: Hash
  /** Log index within a transaction. */
  readonly logIndex: number
  /** Mirror consensus timestamp, if available. */
  readonly timestamp?: string
})[]

/** Invalid page size or unavailable network. */
export type ReadMarketActivityErrorType = VaneErrorType

const marketEvents = abis.market.filter(
  (item) =>
    item.type === 'event' &&
    (item.name === 'CoverPurchased' || item.name === 'CoverSettled'),
)

/**
 * Read bounded market purchase and settlement activity.
 * @example await readMarketActivity(client, { limit: 12 })
 */
export async function readMarketActivity(
  client: VaneClient,
  parameters: ReadMarketActivityParameters,
): Promise<ReadMarketActivityReturnType> {
  const { limit } = parameters
  if (!Number.isInteger(limit) || limit < 1 || limit > 40)
    throw new VaneError('Request between 1 and 40 activity entries.', {
      code: 'invalidActivityLimit',
    })

  const entries: ReadMarketActivityReturnType[number][] = []
  const logs = marketLogs(client)
  for await (const log of logs) {
    const [signature, ...indexed] = log.topics
    if (!signature) continue
    let decoded: ReturnType<typeof decodeEventLog<typeof marketEvents>>
    try {
      decoded = decodeEventLog({
        abi: marketEvents,
        data: log.data,
        topics: [signature, ...indexed],
      })
    } catch {
      continue
    }
    const details =
      decoded.eventName === 'CoverPurchased'
        ? {
            kind: 'purchase' as const,
            beneficiary: decoded.args._beneficiary,
            vault: decoded.args._vault,
            epoch: decoded.args._epoch,
            premiumUsdc: decoded.args._premium,
            maximumPayoutUsdc: decoded.args._maximumPayout,
          }
        : { kind: 'settlement' as const, payoutUsdc: decoded.args._payout }
    entries.push({
      ...details,
      positionId: decoded.args._positionId,
      tx: log.transaction_hash,
      logIndex: log.index,
      ...(log.timestamp ? { timestamp: log.timestamp } : {}),
    })
    if (entries.length === limit) break
  }
  return entries
}

async function* marketLogs(client: VaneClient) {
  const { deployment, publicClient, mirror } = client
  if (!mirror) {
    const latest = await publicClient.getBlockNumber({ cacheTime: 0 })
    yield* readRpcLogs(publicClient, {
      addresses: [deployment.market],
      fromBlock: latest > 2048n ? latest - 2048n : 0n,
      toBlock: latest,
      descending: true,
    })
    return
  }

  const from = BigInt(Math.floor(Date.now() / 1000)) - 7n * 86_400n
  let scanned = 0
  for await (const log of mirror.contractLogs(deployment.market, {
    from: from.toString(),
    order: 'desc',
  })) {
    yield log
    if (++scanned >= 200) break
  }
}
