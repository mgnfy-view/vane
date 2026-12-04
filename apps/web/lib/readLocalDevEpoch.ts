import { abis, type Vane } from '@vane/sdk'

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
