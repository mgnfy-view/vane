import { type Address, decodeEventLog, getAddress, type Hash } from 'viem'

import { abis } from './constants/abis.js'
import { type VaneClient } from './createVaneClient.js'
import { type MirrorContractLog, type MirrorLog } from './makeMirror.js'
import { readRpcLogs } from './utils/readRpcLogs.js'

const eventNames = new Set([
  'PriceReported',
  'PricePosted',
  'CoverBought',
  'CoverPurchased',
  'CoverSettled',
])
const abi = [
  ...abis.feed,
  ...abis.vault,
  ...abis.wallet,
  ...abis.market,
] as const
type EventName =
  | 'PriceReported'
  | 'PricePosted'
  | 'CoverBought'
  | 'CoverPurchased'
  | 'CoverSettled'
type Decoded = ReturnType<typeof decodeEventLog<typeof abi, EventName>>
/** Typed Vane event with the Mirror Node metadata used for resumption. */
export type VaneEvent = Decoded & {
  /** Emitter address. */
  readonly address: Address
  /** Ethereum transaction hash. */
  readonly transactionHash: Hash
  /** Timestamp in seconds.nanoseconds from the local block or Mirror Node. */
  readonly timestamp: string
  /** Log index within the transaction result. */
  readonly index: number
}
/** Per-emitter checkpoints for resuming an inclusive timestamp scan. */
export type EventCursor = Record<
  string,
  {
    /** Latest delivered consensus timestamp in seconds.nanoseconds. */
    readonly timestamp: string
    /** Log identities already processed at that timestamp. */
    readonly delivered: readonly string[]
  }
>

const equal = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase()

function decode(
  log: MirrorLog,
  transactionHash: Hash,
  timestamp: string,
): VaneEvent | undefined {
  const [topic, ...topics] = log.topics
  if (!topic) return undefined
  try {
    const event = decodeEventLog({
      abi,
      data: log.data,
      topics: [topic, ...topics],
    })
    if (!eventNames.has(event.eventName)) return undefined
    return {
      ...event,
      address: getAddress(log.address),
      index: log.index,
      transactionHash,
      timestamp,
      // The event-name set narrows the combined ABI to the public event union.
    } as VaneEvent
  } catch {
    return undefined
  }
}

function time(timestamp: string): bigint {
  const [seconds = '0', nanos = ''] = timestamp.split('.')
  return BigInt(seconds) * 1_000_000_000n + BigInt(nanos.padEnd(9, '0'))
}

function logId(log: Pick<VaneEvent, 'transactionHash' | 'address' | 'index'>) {
  return `${log.transactionHash.toLowerCase()}:${log.address.toLowerCase()}:${log.index}`
}

async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal?.addEventListener('abort', finish, { once: true })
  })
}

/** Contract emitters to follow on the configured deployment. */
export type EventSources = {
  /** Registered price feed addresses. */
  readonly feeds: readonly Address[]
  /** Registered vault addresses. */
  readonly vaults: readonly Address[]
  /** Wallet addresses resolved from the factory. */
  readonly wallets: readonly Address[]
}

/** Local EVM log checkpoint. */
export type RpcEventCursor = {
  /** Block to resume from. */
  blockNumber: bigint
  /** Last processed log index in that block, or -1 before its first log. */
  index: number
}

/** Event polling and recovery options. */
export type WatchEventsParameters = {
  /** Emitters to follow. */
  readonly sources: EventSources
  /** Inclusive consensus timestamp in seconds.nanoseconds. */
  readonly from?: string
  /** First local block to scan. Defaults to the next mined block. */
  readonly fromBlock?: bigint
  /** Mutable local replay checkpoint. */
  readonly rpcCursor?: RpcEventCursor
  /** Mutable checkpoint shared with the caller for later resumption. */
  readonly cursor?: EventCursor
  /** Time in milliseconds between successful polls. */
  readonly intervalMs?: number
  /** Optional caller cancellation. */
  readonly signal?: AbortSignal
  /** Report a transient poll failure and allow retry. */
  readonly onError?: (error: unknown) => void
  /** Handle a decoded event before its source checkpoint advances. */
  readonly onEvent: (event: VaneEvent) => void | Promise<void>
}

/** Unsubscribe and await completion or an unrecovered failure. */
export type WatchEventsReturnType = (() => void) & {
  /** Settles after polling stops and the current callback completes. */
  readonly done: Promise<void>
}

/** An unrecovered Mirror Node error or consumer callback failure. */
export type WatchEventsErrorType = Error

const eventPollMs = 2_500

/**
 * Follow local RPC or Testnet Mirror Node events until unsubscribed. The caller owns the returned completion promise.
 * @example const unsubscribe = watchEvents(client, { sources, onEvent })
 */
export function watchEvents(
  client: VaneClient,
  parameters: WatchEventsParameters,
): WatchEventsReturnType {
  const { signal, onEvent, from, cursor, fromBlock, rpcCursor } = parameters
  if (
    (client.network === 'local' && (from !== undefined || cursor)) ||
    (client.network === 'testnet' && (fromBlock !== undefined || rpcCursor))
  )
    throw new TypeError(
      'Use a block cursor on local or a consensus timestamp cursor on Testnet.',
    )
  if (
    (fromBlock !== undefined && fromBlock < 0n) ||
    (rpcCursor && rpcCursor.blockNumber < 0n)
  )
    throw new RangeError('Event block checkpoints cannot be negative.')
  const interval = parameters.intervalMs ?? eventPollMs
  if (!Number.isFinite(interval) || interval <= 0)
    throw new RangeError('Event poll interval must be positive')
  const controller = new AbortController()
  const stop = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal
  const done = (async () => {
    const events =
      client.network === 'local'
        ? streamRpcEvents(client, parameters, interval, stop)
        : streamMirrorEvents(client, parameters, interval, stop)
    for await (const event of events) {
      await onEvent(event)
    }
  })()

  return Object.assign(() => controller.abort(), { done })
}

function streamMirrorEvents(
  client: Extract<VaneClient, { network: 'testnet' }>,
  options: WatchEventsParameters,
  interval: number,
  signal: AbortSignal,
): AsyncGenerator<VaneEvent> {
  const { deployment, mirror } = client
  return watch()

  async function* watch(): AsyncGenerator<VaneEvent> {
    const { sources, cursor = {}, onError } = options
    const from = options.from ?? `${Math.floor(Date.now() / 1_000)}.000000000`
    const streams = eventStreams(deployment.market, sources)
    const recent = new Set<string>()
    let wait = interval

    while (!signal?.aborted) {
      let failed = false
      for (const [address, names] of streams) {
        if (signal?.aborted) return
        try {
          const previous = cursor[address]
          const seenAtHead = new Set(previous?.delivered ?? [])
          for await (const log of mirror.contractLogs(address, {
            from: previous?.timestamp ?? from,
            signal,
          })) {
            const key = logId({ ...log, transactionHash: log.transaction_hash })
            const head = cursor[address]
            if (head && time(log.timestamp) < time(head.timestamp)) continue
            if (
              head &&
              time(log.timestamp) === time(head.timestamp) &&
              seenAtHead.has(key)
            )
              continue
            const events = await relatedEvents(log, address, names, signal)
            for (const event of events) {
              const id = logId(event)
              if (recent.has(id)) continue
              yield event
              recent.add(id)
              if (recent.size > 8_192) {
                const oldest = recent.values().next()
                if (!oldest.done) recent.delete(oldest.value)
              }
            }
            if (!head || time(log.timestamp) > time(head.timestamp))
              seenAtHead.clear()
            seenAtHead.add(key)
            cursor[address] = {
              timestamp: log.timestamp,
              delivered: [...seenAtHead],
            }
          }
        } catch (error) {
          if (signal?.aborted) return
          if (!onError) throw error
          onError(error)
          failed = true
        }
      }
      await delay(wait, signal)
      wait = failed ? Math.min(wait * 2, 30_000) : interval
    }
  }

  async function relatedEvents(
    log: MirrorContractLog,
    address: Address,
    names: EventName[],
    signal?: AbortSignal,
  ) {
    const event = decode(log, log.transaction_hash, log.timestamp)
    if (
      !event ||
      !equal(address, event.address) ||
      !names.includes(event.eventName)
    )
      return []
    if (event.eventName !== 'CoverBought') return [event]
    const nestedLogs = await mirror.transactionLogs(
      event.transactionHash,
      signal,
    )
    const purchases = nestedLogs
      .filter((nested) => equal(nested.address, deployment.market))
      .map((nested) => decode(nested, event.transactionHash, event.timestamp))
      .filter((nested) => nested?.eventName === 'CoverPurchased')
    if (purchases.length === 0)
      throw new Error('Mirror Node has not indexed the wallet purchase logs')
    return [event, ...purchases].sort((a, b) => a.index - b.index)
  }
}

function eventStreams(market: Address, sources: EventSources) {
  return new Map<Address, EventName[]>([
    [market.toLowerCase() as Address, ['CoverPurchased', 'CoverSettled']],
    ...sources.wallets.map((address): [Address, EventName[]] => [
      address.toLowerCase() as Address,
      ['CoverBought'],
    ]),
    ...sources.vaults.map((address): [Address, EventName[]] => [
      address.toLowerCase() as Address,
      ['PricePosted'],
    ]),
    ...sources.feeds.map((address): [Address, EventName[]] => [
      address.toLowerCase() as Address,
      ['PriceReported'],
    ]),
  ])
}

async function* streamRpcEvents(
  client: VaneClient,
  options: WatchEventsParameters,
  interval: number,
  signal: AbortSignal,
): AsyncGenerator<VaneEvent> {
  const { publicClient, deployment } = client
  const streams = eventStreams(deployment.market, options.sources)
  const cursor = options.rpcCursor ?? {
    blockNumber:
      options.fromBlock ?? (await publicClient.getBlockNumber()) + 1n,
    index: -1,
  }

  while (!signal.aborted) {
    try {
      const latest = await publicClient.getBlockNumber({ cacheTime: 0 })
      const end = cursor.blockNumber + 255n
      const toBlock = end < latest ? end : latest
      if (cursor.blockNumber <= toBlock) {
        for await (const log of readRpcLogs(publicClient, {
          addresses: [...streams.keys()],
          fromBlock: cursor.blockNumber,
          toBlock,
        })) {
          if (signal.aborted) return
          if (
            log.blockNumber === cursor.blockNumber &&
            log.index <= cursor.index
          )
            continue
          const event = decode(log, log.transaction_hash, log.timestamp)
          const names = streams.get(log.address.toLowerCase() as Address)
          if (event && names?.includes(event.eventName)) yield event
          cursor.blockNumber = log.blockNumber
          cursor.index = log.index
        }
        cursor.blockNumber = toBlock + 1n
        cursor.index = -1
      }
    } catch (error) {
      if (signal.aborted) return
      if (!options.onError) throw error
      options.onError(error)
    }
    await delay(interval, signal)
  }
}
