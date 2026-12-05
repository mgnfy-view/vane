import { type Address, decodeEventLog, getAddress, toEventSelector } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { readPosition } from './positions.js'

export type ReadEpochAveragesParameters = { readonly feed: Address }
export type ReadEpochAveragesErrorType = VaneErrorType | Error

type EpochAverage = {
  readonly epoch: bigint
  readonly saleStartSec: bigint
  readonly coverEndSec: bigint
  readonly saleOpenPriceUsdc: bigint
  readonly averagePriceUsdc: bigint
}

type Payout = { positions: number; amountUsdc: bigint }

export type ReadEpochAveragesReturnType = {
  readonly historyStartSec: bigint
  readonly rows: readonly (EpochAverage & { readonly payout?: Payout })[]
  readonly payoutUnavailable: boolean
}

const settleEvent = abis.market.find(
  (item) => item.type === 'event' && item.name === 'CoverSettled',
)
if (!settleEvent) throw new Error('Market ABI is missing CoverSettled.')

const eventSelector = toEventSelector(settleEvent)
const historyEpochs = 3n

/** Compare recent completed cover averages against the matching sale-open prices. */
export async function readEpochAverages(
  client: VaneClient,
  parameters: ReadEpochAveragesParameters,
): Promise<ReadEpochAveragesReturnType> {
  const { feed } = parameters
  const { publicClient, deployment } = client
  const target = { address: deployment.market, abi: abis.market } as const
  const index = { address: getAddress(feed), abi: abis.feed } as const
  const [head, [firstSale, , firstEnd], duration, [firstObservationSec]] =
    await Promise.all([
      publicClient.getBlock({ blockTag: 'latest' }),
      publicClient.readContract({
        ...target,
        functionName: 'epochTimes',
        args: [0n],
      }),
      publicClient.readContract({ ...target, functionName: 'coverDuration' }),
      publicClient.readContract({
        ...index,
        functionName: 'observations',
        args: [0n],
      }),
    ])

  const currentEpoch =
    head.timestamp > firstSale ? (head.timestamp - firstSale) / duration : 0n
  const oldest =
    currentEpoch >= historyEpochs ? currentEpoch - historyEpochs + 1n : 0n
  const historyStart = firstSale + oldest * duration
  const historyStartSec =
    historyStart > head.timestamp ? firstObservationSec : historyStart
  if (head.timestamp < firstEnd)
    return { historyStartSec, payoutUnavailable: false, rows: [] }

  const lastCompleted = (head.timestamp - firstEnd) / duration
  const rows = await Promise.all(
    Array.from(
      {
        length: Number(
          lastCompleted + 1n < historyEpochs
            ? lastCompleted + 1n
            : historyEpochs,
        ),
      },
      async (_, offset) => {
        const epoch = lastCompleted - BigInt(offset)
        const [saleStartSec, coverStartSec, coverEndSec] =
          await publicClient.readContract({
            ...target,
            functionName: 'epochTimes',
            args: [epoch],
          })
        if (saleStartSec < firstObservationSec) return undefined
        const [saleOpenPriceUsdc, averagePriceUsdc] = await Promise.all([
          publicClient.readContract({
            ...index,
            functionName: 'priceAt',
            args: [saleStartSec],
          }),
          publicClient.readContract({
            ...index,
            functionName: 'averagePrice',
            args: [coverStartSec, coverEndSec],
          }),
        ])
        return {
          epoch,
          saleStartSec,
          coverEndSec,
          saleOpenPriceUsdc,
          averagePriceUsdc,
        }
      },
    ),
  )
  const completed = rows.filter((row) => row !== undefined)
  const earliest = completed.at(-1)
  if (!earliest)
    return { historyStartSec, payoutUnavailable: false, rows: completed }

  const payouts = await readPayouts(
    client,
    index.address,
    completed,
    earliest.coverEndSec,
    head.number,
  ).catch(() => undefined)
  return {
    historyStartSec: earliest.saleStartSec,
    payoutUnavailable: !payouts,
    rows: completed.map((row) => {
      const payout = payouts?.get(row.epoch)
      return payout ? { ...row, payout } : row
    }),
  }
}

async function readPayouts(
  client: VaneClient,
  feed: Address,
  epochs: readonly EpochAverage[],
  fromSec: bigint,
  toBlock: bigint,
) {
  const requested = new Set(epochs.map(({ epoch }) => epoch))
  const entries = new Map<bigint, bigint>()
  const { publicClient, deployment, mirror } = client
  if (mirror) {
    for await (const log of mirror.contractLogs(deployment.market, {
      from: fromSec.toString(),
      topics: [eventSelector],
      signal: AbortSignal.timeout(8_000),
    })) {
      const [signature, ...topics] = log.topics
      if (signature !== eventSelector || !settleEvent) continue
      const { args } = decodeEventLog({
        abi: [settleEvent],
        data: log.data,
        topics: [signature, ...topics],
      })
      entries.set(args._positionId, args._payout)
    }
  } else if (settleEvent) {
    const fromBlock = await findLocalBlock(client, fromSec, toBlock)
    const logs = await publicClient.getLogs({
      address: deployment.market,
      event: settleEvent,
      strict: true,
      fromBlock,
      toBlock,
    })
    for (const { args } of logs) entries.set(args._positionId, args._payout)
  }

  const payouts = new Map<bigint, Payout>()
  const positions = [...entries]
  for (let offset = 0; offset < positions.length; offset += 8) {
    await Promise.all(
      positions.slice(offset, offset + 8).map(async ([id, amountUsdc]) => {
        const position = await readPosition(client, { id })
        if (
          position.index.toLowerCase() !== feed.toLowerCase() ||
          !requested.has(position.epoch)
        )
          return
        const payout = payouts.get(position.epoch) ?? {
          positions: 0,
          amountUsdc: 0n,
        }
        payout.positions++
        payout.amountUsdc += amountUsdc
        payouts.set(position.epoch, payout)
      }),
    )
  }
  return payouts
}

async function findLocalBlock(
  client: VaneClient,
  timestamp: bigint,
  high: bigint,
) {
  const { publicClient } = client
  let step = 1n
  let low = high > 0n ? high - 1n : 0n
  while (
    low > 0n &&
    (await publicClient.getBlock({ blockNumber: low })).timestamp >= timestamp
  ) {
    high = low
    step *= 2n
    low = high > step ? high - step : 0n
  }
  while (low < high) {
    const middle = (low + high) / 2n
    const block = await publicClient.getBlock({ blockNumber: middle })
    if (block.timestamp < timestamp) low = middle + 1n
    else high = middle
  }
  return low
}
