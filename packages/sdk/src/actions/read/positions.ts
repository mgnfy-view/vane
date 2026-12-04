import {
  type Address,
  type ContractFunctionReturnType,
  decodeEventLog,
  type Hex,
  pad,
  toEventSelector,
} from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError, type VaneErrorType } from '../../errors/VaneError.js'
import { readAtBlock } from '../../utils/readAtBlock.js'
import { readRpcLogs } from '../../utils/readRpcLogs.js'

/** Parameters for the position read. */
export type ReadPositionParameters = {
  /** Global cover position ID. */
  readonly id: bigint
}

/** Decoded position state. */
export type ReadPositionReturnType = ContractFunctionReturnType<
  typeof abis.market,
  'view',
  'positionAt'
>

/** A failed contract read or unavailable relay. */
export type ReadPositionErrorType = VaneErrorType

/**
 * Read one cover position.
 * @example await readPosition(client, { id : 0n })
 */
export async function readPosition(
  client: VaneClient,
  parameters: ReadPositionParameters,
): Promise<ReadPositionReturnType> {
  const { id } = parameters
  return readAtBlock(client, `position:${id}`, (selection) =>
    client.publicClient.readContract({
      abi: abis.market,
      address: client.deployment.market,
      functionName: 'positionAt',
      args: [id],
      ...selection,
    }),
  )
}

/** Filter for recent purchases. */
export type ReadPositionsParameters = {
  /** Purchasing policy wallet or underwriting vault. */
  readonly address: Address
  /** Indexed purchase field to filter. */
  readonly by: 'beneficiary' | 'vault'
  /** Number of positions to return, from 1 to 20. */
  readonly limit: number
  /** Number of days of purchase history to scan, from 1 to 90. Defaults to 30. */
  readonly lookbackDays?: number
}

/** Current position state, newest first in chain order. */
export type ReadPositionsReturnType = readonly (ReadPositionReturnType & {
  /** Global position ID. */
  readonly id: bigint
  /** Last covered instant is before this Unix timestamp in seconds. */
  readonly coverEndSec: bigint
  /** Purchase timestamp in seconds.nanoseconds, from the local block or Mirror Node. */
  readonly purchasedAt: string
})[]

/** Invalid limit, unavailable Mirror Node, or unavailable relay. */
export type ReadPositionsErrorType = VaneErrorType

const daySec = 86_400n
const coverPurchased = toEventSelector(
  'CoverPurchased(uint256,address,address,uint256,uint256,uint256)',
)

/**
 * Discover owner positions from indexed purchase logs and read live settlement state.
 * @example await readPositions(client, { address: wallet, by: 'beneficiary', limit: 10 })
 */
export async function readPositions(
  client: VaneClient,
  parameters: ReadPositionsParameters,
): Promise<ReadPositionsReturnType> {
  const { address, by, limit, lookbackDays = 30 } = parameters
  if (!Number.isInteger(limit) || limit < 1 || limit > 20)
    throw new VaneError('Request between 1 and 20 positions.', {
      code: 'invalidPositionLimit',
    })

  if (!Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 90)
    throw new VaneError('Search between 1 and 90 days of purchases.', {
      code: 'invalidPositionLookback',
    })

  const logs = purchaseLogs(client, address, by, lookbackDays)
  const positions: ReadPositionsReturnType[number][] = []
  const seen = new Set<bigint>()
  for await (const log of logs) {
    const [signature, ...indexedTopics] = log.topics
    if (signature !== coverPurchased) continue
    const { args } = decodeEventLog({
      abi: abis.market,
      eventName: 'CoverPurchased',
      data: log.data,
      topics: [signature, ...indexedTopics],
    })
    const id = args._positionId
    const indexed = by === 'beneficiary' ? args._beneficiary : args._vault
    if (seen.has(id) || indexed.toLowerCase() !== address.toLowerCase())
      continue
    seen.add(id)

    const position = await readPosition(client, { id })
    const coverEndSec = await readCoverEnd(client, position.epoch)
    positions.push({ ...position, id, coverEndSec, purchasedAt: log.timestamp })
    if (positions.length === limit) break
  }
  return positions
}

async function* purchaseLogs(
  client: VaneClient,
  address: Address,
  by: ReadPositionsParameters['by'],
  lookbackDays: number,
) {
  const { publicClient, deployment, mirror } = client
  if (!mirror) {
    const latest = await publicClient.getBlock()
    if (latest.number === null) return
    const cutoff = latest.timestamp - BigInt(lookbackDays) * daySec
    for await (const log of readRpcLogs(publicClient, {
      addresses: [deployment.market],
      fromBlock: latest.number > 2048n ? latest.number - 2048n : 0n,
      toBlock: latest.number,
      descending: true,
    })) {
      if (BigInt(log.timestamp.split('.')[0] ?? '0') < cutoff) break
      yield log
    }
    return
  }

  const topics: ReadonlyArray<Hex | undefined> =
    by === 'beneficiary'
      ? [coverPurchased, undefined, pad(address)]
      : [coverPurchased, undefined, undefined, pad(address)]

  let endSec = BigInt(Math.floor(Date.now() / 1000)) + 1n
  const oldestSec = endSec - BigInt(lookbackDays) * daySec
  while (endSec > oldestSec) {
    // Hedera requires a bounded timestamp range of at most seven days with indexed topics.
    const rangeStartSec = endSec - 7n * daySec
    const startSec = rangeStartSec < oldestSec ? oldestSec : rangeStartSec
    yield* mirror.contractLogs(deployment.market, {
      order: 'desc',
      topics,
      from: startSec.toString(),
      before: endSec.toString(),
    })
    endSec = startSec
  }
}

async function readCoverEnd(client: VaneClient, epoch: bigint) {
  return readAtBlock(client, `coverEnd:${epoch}`, async (selection) => {
    const [, , coverEndSec] = await client.publicClient.readContract({
      abi: abis.market,
      address: client.deployment.market,
      functionName: 'epochTimes',
      args: [epoch],
      ...selection,
    })
    return coverEndSec
  })
}
