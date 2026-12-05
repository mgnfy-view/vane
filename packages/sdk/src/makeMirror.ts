import {
  type Address,
  getAddress,
  type Hash,
  type Hex,
  isAddress,
  isHex,
} from 'viem'
import { z } from 'zod'

import { hederaEntityIdSchema } from './constants/decisionTopic.js'
import { VaneError } from './errors/VaneError.js'

/** A decoded EVM log envelope from the Mirror Node. */
export type MirrorLog = {
  /** Emitting contract address. */
  readonly address: Address
  /** Log data bytes. */
  readonly data: Hex
  /** Log topics. */
  readonly topics: readonly Hex[]
  /** Log index in the transaction result. */
  readonly index: number
}
/** A contract log with its consensus order and transaction identifier. */
export type MirrorContractLog = MirrorLog & {
  /** Consensus timestamp as seconds.nanoseconds. */
  readonly timestamp: string
  /** Ethereum transaction hash. */
  readonly transaction_hash: Hash
}
/** Public message returned by the HCS mirror API. */
export type MirrorTopicMessage = {
  /** Consensus timestamp as seconds.nanoseconds. */
  readonly consensus_timestamp: string
  /** Base64-encoded message body. */
  readonly message: string
  /** One-based topic sequence. */
  readonly sequence_number: bigint
  /** Native topic identifier. */
  readonly topic_id: string
}

const keySchema = z.object({
  _type: z.enum(['ECDSA_SECP256K1', 'ED25519', 'ProtobufEncoded']),
  key: z.string().regex(/^(?:[0-9a-f]{2})+$/i),
})

const accountInfoSchema = z.object({
  account: hederaEntityIdSchema,
  evm_address: z
    .string()
    .regex(/^0x[0-9a-f]{40}$/i)
    .transform((value) => getAddress(value))
    .nullish(),
  memo: z.string(),
  key: keySchema.nullable(),
})

const topicInfoSchema = z.object({
  topic_id: hederaEntityIdSchema,
  submit_key: keySchema.nullable(),
  deleted: z.boolean().nullable(),
})

const topicCreationSchema = z.object({
  entity_id: hederaEntityIdSchema.nullish(),
  name: z.string(),
  result: z.string(),
  transaction_id: z.string(),
})

/** Native account ID, memo, and public key from the Mirror Node. */
export type MirrorAccountInfo = z.infer<typeof accountInfoSchema>

/** Public topic ID, deletion status, and submit key from the Mirror Node. */
export type MirrorTopicInfo = z.infer<typeof topicInfoSchema>

/** Paged Mirror Node REST operations. */
export type MirrorClient = {
  /** Page over logs beginning at an inclusive consensus timestamp. */
  readonly contractLogs: (
    address: string,
    options?: MirrorContractLogOptions,
  ) => AsyncGenerator<MirrorContractLog>
  /** Read all logs for one Ethereum transaction. */
  readonly transactionLogs: (
    hash: Hash,
    signal?: AbortSignal,
  ) => Promise<MirrorLog[]>
  /** Page over messages beginning at an inclusive consensus timestamp. */
  readonly topicMessages: (
    topic: string,
    options?: MirrorPageOptions,
  ) => AsyncGenerator<MirrorTopicMessage>
  /** Read a single message by its one-based sequence, if indexed. */
  readonly topicMessage: (
    topic: string,
    sequence: bigint,
    signal?: AbortSignal,
  ) => Promise<MirrorTopicMessage | undefined>
  /** Page over topic IDs created with the given agent as payer, newest first. */
  readonly createdTopics: (
    agent: string,
    signal?: AbortSignal,
  ) => AsyncGenerator<string>
  /** Resolve the account memo and public key by native ID or EVM address. */
  readonly accountInfo: (
    account: string,
    signal?: AbortSignal,
  ) => Promise<MirrorAccountInfo | undefined>
  /** Read topic status and submit key by native topic ID. */
  readonly topicInfo: (
    topic: string,
    signal?: AbortSignal,
  ) => Promise<MirrorTopicInfo | undefined>
  /** Resolve an EVM alias to a native account ID. */
  readonly accountId: (
    address: Address,
    signal?: AbortSignal,
  ) => Promise<string>
}

/** Paging controls for an inclusive timestamp scan. */
export type MirrorPageOptions = {
  /** Consensus timestamp in seconds.nanoseconds. */
  readonly from?: string
  /** Optional caller cancellation. */
  readonly signal?: AbortSignal
  /** Sort consensus timestamps oldest or newest first. */
  readonly order?: 'asc' | 'desc'
}

/** Paging controls for indexed contract logs. */
export type MirrorContractLogOptions = MirrorPageOptions & {
  /** Topic filters by indexed position. Undefined positions are wildcards. */
  readonly topics?: readonly (Hex | undefined)[]
  /** Exclusive consensus timestamp upper bound. */
  readonly before?: string
}

/** Create a REST client with bounded requests and origin-checked pagination. */
export function makeMirror(
  baseUrl: string,
  fetcher: typeof fetch = fetch,
): MirrorClient {
  const origin = new URL(baseUrl)

  async function get(
    url: URL,
    signal?: AbortSignal,
    allowMissing = false,
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(10_000)
    const response = await fetcher(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (response.status === 404 && allowMissing) return undefined
    if (!response.ok)
      throw new Error(
        `Mirror Node returned HTTP ${response.status} for ${url.pathname}`,
      )
    return response.json()
  }
  async function* pages<Entry>(
    pathname: string,
    collection: 'logs' | 'messages' | 'transactions',
    decode: (row: unknown) => Entry,
    params: URLSearchParams,
    signal?: AbortSignal,
  ): AsyncGenerator<Entry> {
    let url = new URL(pathname, origin)
    url.search = params.toString()
    const visited = new Set<string>()
    for (;;) {
      if (visited.has(url.href))
        throw new Error('Mirror Node returned a repeated pagination link')
      visited.add(url.href)
      const page = asObject(await get(url, signal))
      const rows = asArray(page[collection])
      const { next: link } = asObject(page.links)
      if (link !== null && typeof link !== 'string') throw invalidPayload()

      for (const row of rows) yield decode(row)
      if (!link) return

      const next = new URL(link, url)
      if (next.origin !== origin.origin || next.pathname !== pathname)
        throw new Error('Invalid Mirror Node pagination link')
      url = next
    }
  }

  return {
    contractLogs(
      address: Address | string,
      opts: MirrorContractLogOptions = {},
    ) {
      const params = new URLSearchParams({
        order: opts.order ?? 'asc',
        limit: '100',
      })
      if (opts.from) params.append('timestamp', `gte:${opts.from}`)
      if (opts.before) params.append('timestamp', `lt:${opts.before}`)
      opts.topics?.forEach((topic, index) => {
        if (topic !== undefined) params.set(`topic${index}`, topic)
      })
      return pages(
        `/api/v1/contracts/${encodeURIComponent(address)}/results/logs`,
        'logs',
        parseContractLog,
        params,
        opts.signal,
      )
    },
    async transactionLogs(hash: Hash, signal?: AbortSignal) {
      const result = asObject(
        await get(new URL(`/api/v1/contracts/results/${hash}`, origin), signal),
      )
      return asArray(result.logs).map(parseLog)
    },
    topicMessages(topic: string, opts: MirrorPageOptions = {}) {
      const params = new URLSearchParams({
        order: opts.order ?? 'asc',
        limit: '100',
      })
      if (opts.from) params.set('timestamp', `gte:${opts.from}`)
      return pages(
        `/api/v1/topics/${encodeURIComponent(topic)}/messages`,
        'messages',
        parseTopicMessage,
        params,
        opts.signal,
      )
    },
    async topicMessage(topic, sequence, signal) {
      const url = new URL(
        `/api/v1/topics/${encodeURIComponent(topic)}/messages/${sequence}`,
        origin,
      )
      const body = await get(url, signal, true)
      return body === undefined ? undefined : parseTopicMessage(body)
    },
    async *createdTopics(agent, signal) {
      const payer = hederaEntityIdSchema.parse(agent)
      const params = new URLSearchParams({
        'account.id': payer,
        transactiontype: 'CONSENSUSCREATETOPIC',
        result: 'success',
        order: 'desc',
        limit: '100',
      })

      for await (const tx of pages(
        '/api/v1/transactions',
        'transactions',
        (row) => topicCreationSchema.parse(row),
        params,
        signal,
      )) {
        if (
          tx.name === 'CONSENSUSCREATETOPIC' &&
          tx.result === 'SUCCESS' &&
          tx.entity_id &&
          tx.transaction_id.split('-')[0] === payer
        ) {
          yield tx.entity_id
        }
      }
    },
    async accountInfo(account, signal) {
      const url = new URL(
        `/api/v1/accounts/${encodeURIComponent(account)}`,
        origin,
      )
      url.searchParams.set('transactions', 'false')
      const body = await get(url, signal, true)
      return body === undefined ? undefined : accountInfoSchema.parse(body)
    },
    async topicInfo(topic, signal) {
      const url = new URL(`/api/v1/topics/${encodeURIComponent(topic)}`, origin)
      const body = await get(url, signal, true)
      return body === undefined ? undefined : topicInfoSchema.parse(body)
    },
    async accountId(address: Address, signal?: AbortSignal): Promise<string> {
      const url = new URL(
        `/api/v1/accounts/${encodeURIComponent(address)}`,
        origin,
      )
      url.searchParams.set('transactions', 'false')
      const { account } = asObject(await get(url, signal))
      if (typeof account !== 'string' || !/^\d+\.\d+\.\d+$/.test(account))
        throw invalidPayload()
      return account
    },
  }
}

function parseContractLog(row: unknown): MirrorContractLog {
  const { timestamp, transaction_hash } = asObject(row)
  if (
    typeof timestamp !== 'string' ||
    !/^\d+\.\d{1,9}$/.test(timestamp) ||
    !isHex(transaction_hash) ||
    transaction_hash.length !== 66
  )
    throw invalidPayload()

  return { ...parseLog(row), timestamp, transaction_hash }
}

function parseLog(row: unknown): MirrorLog {
  const { address, data, topics, index } = asObject(row)
  if (
    typeof address !== 'string' ||
    !isAddress(address, { strict: false }) ||
    !isHex(data) ||
    !Array.isArray(topics) ||
    !topics.every((topic: unknown) => isHex(topic)) ||
    typeof index !== 'number' ||
    !Number.isSafeInteger(index) ||
    index < 0
  )
    throw invalidPayload()

  return { address: getAddress(address), data, topics, index }
}

function parseTopicMessage(row: unknown): MirrorTopicMessage {
  const { consensus_timestamp, message, sequence_number, topic_id } =
    asObject(row)
  if (
    typeof consensus_timestamp !== 'string' ||
    typeof message !== 'string' ||
    typeof sequence_number !== 'number' ||
    !Number.isSafeInteger(sequence_number) ||
    typeof topic_id !== 'string'
  )
    throw invalidPayload()

  return {
    consensus_timestamp,
    message,
    sequence_number: BigInt(sequence_number),
    topic_id,
  }
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalidPayload()
  // Each member remains unknown until its endpoint-specific check.
  return value as Record<string, unknown>
}

function asArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw invalidPayload()
  return value
}

function invalidPayload(): VaneError {
  return new VaneError('The Mirror Node returned an invalid payload.', {
    code: 'invalidMirrorPayload',
  })
}
