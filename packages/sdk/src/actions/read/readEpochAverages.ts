import { type Address, getAddress } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'

export type ReadEpochAveragesParameters = { readonly feed: Address }
export type ReadEpochAveragesErrorType = VaneErrorType | Error
export type ReadEpochAveragesReturnType = {
  readonly rows: readonly {
    readonly epoch: bigint
    readonly averagePriceUsdc: bigint
  }[]
}

/** Read up to three completed cover periods with a full feed history, newest first. */
export async function readEpochAverages(
  client: VaneClient,
  parameters: ReadEpochAveragesParameters,
): Promise<ReadEpochAveragesReturnType> {
  const { publicClient, deployment } = client
  const feed = { address: getAddress(parameters.feed), abi: abis.feed } as const
  const [head, [, firstStart, firstEnd], [firstObservation]] =
    await Promise.all([
      publicClient.getBlock(),
      publicClient.readContract({
        address: deployment.market,
        abi: abis.market,
        functionName: 'epochTimes',
        args: [0n],
      }),
      publicClient.readContract({
        ...feed,
        functionName: 'observations',
        args: [0n],
      }),
    ])
  const duration = firstEnd - firstStart
  if (head.timestamp < firstEnd) return { rows: [] }
  const latest = (head.timestamp - firstEnd) / duration
  const rows = []
  for (let epoch = latest; epoch >= 0n && rows.length < 3; epoch--) {
    const start = firstStart + epoch * duration
    if (start < firstObservation) break
    rows.push(
      publicClient
        .readContract({
          ...feed,
          functionName: 'averagePrice',
          args: [start, start + duration],
        })
        .then((averagePriceUsdc) => ({ epoch, averagePriceUsdc })),
    )
  }
  return { rows: await Promise.all(rows) }
}
