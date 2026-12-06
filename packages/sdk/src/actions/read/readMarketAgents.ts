import { type Address, decodeEventLog, isAddressEqual } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError } from '../../errors/VaneError.js'
import { type MirrorContractLog } from '../../makeMirror.js'
import { readRpcLogs } from '../../utils/readRpcLogs.js'

export type ReadMarketAgentsParameters = {
  readonly limit: number
  readonly signal?: AbortSignal
}

export type ReadMarketAgentsReturnType = readonly {
  readonly owner: Address
  readonly account: Address
  readonly role: 'buyer' | 'underwriter'
}[]

const creationEvents = [
  ...abis.market.filter(
    (item) => item.type === 'event' && item.name === 'VaultCreated',
  ),
  ...abis.factory.filter(
    (item) => item.type === 'event' && item.name === 'WalletCreated',
  ),
]

/** Discover managed accounts by creation time. Delegates may have changed since creation. */
export async function readMarketAgents(
  client: VaneClient,
  { limit, signal = AbortSignal.timeout(8_000) }: ReadMarketAgentsParameters,
): Promise<ReadMarketAgentsReturnType> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new VaneError('Request between 1 and 100 market agents.', {
      code: 'invalidAgentLimit',
    })
  const { market, factory } = client.deployment
  const mirror = client.mirror
  if (mirror) {
    try {
      const groups = await Promise.all(
        [market, factory].map((address) =>
          collect(mirror.contractLogs(address, { order: 'desc', signal })),
        ),
      )
      return groups
        .flat()
        .sort(
          (a, b) => b.timestamp.localeCompare(a.timestamp) || b.index - a.index,
        )
        .slice(0, limit)
        .map(({ entry }) => entry)
    } catch {
      signal.throwIfAborted()
    }
  }

  const latest = await client.publicClient.getBlockNumber()
  const rows = []
  for (
    let end = latest;
    end >= 0n && end > latest - 2048n && rows.length < limit;
    end -= 128n
  ) {
    signal.throwIfAborted()
    const logs = readRpcLogs(client.publicClient, {
      addresses: [market, factory],
      fromBlock: end >= 127n ? end - 127n : 0n,
      toBlock: end,
      descending: true,
    })
    rows.push(...(await collect(logs)).map(({ entry }) => entry))
  }
  return rows.slice(0, limit)

  async function collect(logs: AsyncIterable<MirrorContractLog>) {
    const rows = []
    for await (const log of logs) {
      signal.throwIfAborted()
      const [topic, ...rest] = log.topics
      if (!topic) continue
      try {
        const event = decodeEventLog({
          abi: creationEvents,
          data: log.data,
          topics: [topic, ...rest],
        })
        const buyer = event.eventName === 'WalletCreated'
        if (!isAddressEqual(log.address, buyer ? factory : market)) continue
        const entry: ReadMarketAgentsReturnType[number] = {
          owner: event.args._owner,
          account: buyer ? event.args._wallet : event.args._vault,
          role: buyer ? 'buyer' : 'underwriter',
        }
        rows.push({
          entry,
          timestamp: sortTimestamp(log.timestamp),
          index: log.index,
        })
        if (rows.length === limit) break
      } catch {
        // Market activity also contains purchases and settlements.
      }
    }
    return rows
  }
}

// Mirror timestamps can have different second and fractional-second widths.
function sortTimestamp(timestamp: string) {
  const [seconds, nanos = ''] = timestamp.split('.')
  return (seconds ?? '').padStart(20, '0') + nanos.padEnd(9, '0')
}
