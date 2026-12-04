import { type Address, type PublicClient } from 'viem'

import { type MirrorContractLog } from '../makeMirror.js'

/** An EVM log with a block checkpoint and timestamp in the shared event format. */
export type RpcContractLog = MirrorContractLog & {
  /** Number of the block that included the transaction. */
  readonly blockNumber: bigint
}

/** Read a bounded inclusive block range in chain order or newest first. */
export async function* readRpcLogs(
  client: PublicClient,
  parameters: {
    readonly addresses: readonly Address[]
    readonly fromBlock: bigint
    readonly toBlock: bigint
    readonly descending?: boolean
  },
): AsyncGenerator<RpcContractLog> {
  const { addresses, fromBlock, toBlock, descending } = parameters
  if (!addresses.length || fromBlock > toBlock) return

  const logs = await client.getLogs({
    address: [...addresses],
    fromBlock,
    toBlock,
  })
  if (descending) logs.reverse()
  const timestamps = new Map<bigint, string>()

  for (const log of logs) {
    const { blockNumber, logIndex, transactionHash } = log
    if (blockNumber === null || logIndex === null || !transactionHash) continue
    let timestamp = timestamps.get(blockNumber)
    if (!timestamp) {
      const block = await client.getBlock({ blockNumber })
      timestamp = `${block.timestamp}.000000000`
      timestamps.set(blockNumber, timestamp)
    }

    yield {
      address: log.address,
      data: log.data,
      topics: log.topics,
      transaction_hash: transactionHash,
      index: logIndex,
      timestamp,
      blockNumber,
    }
  }
}
