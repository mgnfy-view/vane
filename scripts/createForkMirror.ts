import { type getHtsStorageAt } from '@hashgraph/system-contracts-forking'
import { z } from 'zod'

type ForkMirror = Parameters<typeof getHtsStorageAt>[3] & {
  readonly readBlockHash: (block: number) => Promise<string>
}
const record = z.record(z.string(), z.unknown())
const blockSchema = z.object({
  hash: z.string().regex(/^(?:0x)?[\da-f]{96}$/i),
  timestamp: z.object({ to: z.string() }),
})
const accountSchema = z.object({
  account: z.string(),
  evm_address: z.string().nullish(),
})
const balanceSchema = z.object({
  balances: z.array(z.object({ balance: z.number().int() })),
})
const tokenRelationshipSchema = z.object({
  tokens: z.array(
    z.object({ token_id: z.string(), automatic_association: z.boolean() }),
  ),
})
const allowanceSchema = z.object({
  allowances: z.array(z.object({ amount: z.number().int() })),
})

/** Supply the Hedera state requested by the upstream HTS storage adapter. */
export function createForkMirror(baseUrl: string): ForkMirror {
  const origin = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  const cache = new Map<string, Promise<unknown>>()

  async function get<Schema extends z.ZodType>(path: string, schema: Schema) {
    if (!cache.has(path)) {
      const pending = read(new URL(path, origin)).catch((error: unknown) => {
        cache.delete(path)
        throw error
      })
      cache.set(path, pending)
    }
    const value = await cache.get(path)
    return value === null ? null : schema.parse(value)
  }

  async function readBlock(block: number) {
    const state = await get(`blocks/${block}`, blockSchema)
    if (!state)
      throw new Error('The Hedera fork block is missing from the Mirror Node.')
    return state
  }

  async function atBlock(block: number) {
    return `timestamp=${(await readBlock(block)).timestamp.to}`
  }

  return {
    async readBlockHash(block) {
      return (await readBlock(block)).hash
    },
    async getTokenById(id, block) {
      return get(`tokens/${id}?${await atBlock(block)}`, record)
    },
    async getAccount(id, block) {
      const entry = await get(
        `accounts/${id}?transactions=false&${await atBlock(block)}`,
        accountSchema,
      )
      if (!entry) return null
      return { account: entry.account, evm_address: entry.evm_address ?? '' }
    },
    async getBalanceOfToken(token, account, block) {
      return get(
        `tokens/${token}/balances?account.id=${account}&${await atBlock(block)}`,
        balanceSchema,
      )
    },
    async getTokenRelationship(account, token) {
      return get(
        `accounts/${account}/tokens?token.id=${token}`,
        tokenRelationshipSchema,
      )
    },
    async getAllowanceForToken(owner, token, spender) {
      return get(
        `accounts/${owner}/allowances/tokens?token.id=${token}&spender.id=${spender}`,
        allowanceSchema,
      )
    },
    // The local runner emulates a single fungible token.
    getNftByTokenIdAndSerial: async () => null,
    getAllowanceForNFT: async () => null,
  }
}

async function read(url: URL) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status === 404) return null
  if (!response.ok)
    throw new Error(`Hedera Mirror Node returned HTTP ${response.status}.`)
  return (await response.json()) as unknown
}
