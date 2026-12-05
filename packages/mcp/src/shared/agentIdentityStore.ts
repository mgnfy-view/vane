import { type Pool } from 'pg'
import { type Address, type Hash, isHash } from 'viem'
import { z } from 'zod'

import { localTopicSchema, VaneError } from '@vane/sdk'

import { address } from '../schemas.js'

const decimal = z.string().regex(/^(0|[1-9]\d{0,77})$/)
const topic = z.union([z.string().regex(/^0\.0\.[1-9]\d*$/), localTopicSchema])
const hash = z.custom<Hash>(
  (value) => typeof value === 'string' && isHash(value),
)
const confirmation = z.strictObject({ agentId: decimal, transactionHash: hash })
const identityState = z.strictObject({
  current: confirmation
    .extend({
      topicId: topic,
      delegate: address,
      agentUri: z.string(),
    })
    .optional(),
  pending: z
    .strictObject({
      attemptId: z.uuid(),
      delegate: address,
      account: address,
      previousTopicClosedAt: decimal.optional(),
      topicId: topic.optional(),
      approval: z
        .strictObject({
          agentUri: z.string(),
          fromBlock: decimal,
          scanFromBlock: decimal.optional(),
          deadlineSec: decimal,
          submittedHash: hash.optional(),
        })
        .optional(),
      confirmation: confirmation.optional(),
    })
    .optional(),
})

/** Durable confirmed identity and its current bootstrap or replacement attempt. */
export type IdentityState = z.infer<typeof identityState>

/** Serialize bootstrap across requests and persist each checkpoint before the next transaction. */
export function agentIdentityStore(parameters: {
  readonly pool: Pool
  readonly chainId: number
  readonly market: Address
  readonly owner: Address
  readonly role: 'buyer' | 'underwriter'
}) {
  const { pool, chainId, market, owner, role } = parameters
  const key = [chainId, market.toLowerCase(), owner.toLowerCase(), role]
  const lock = `vane:identity:${key.join(':')}`
  const select = `SELECT state FROM vane_agent_identities
    WHERE chain_id = $1 AND market = $2 AND owner = $3 AND role = $4`

  return {
    async read(): Promise<IdentityState> {
      const {
        rows: [row],
      } = await pool.query<{ state: unknown }>(select, key)
      return row ? identityState.parse(row.state) : {}
    },
    async run<Result>(
      action: (
        state: IdentityState,
        save: (value: IdentityState) => Promise<void>,
      ) => Promise<Result>,
    ): Promise<Result> {
      const connection = await pool.connect()
      let locked = false
      try {
        const {
          rows: [result],
        } = await connection.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired',
          [lock],
        )
        locked = result?.acquired === true
        if (!locked)
          throw new VaneError('Identity setup is in progress. Retry shortly.', {
            code: 'identityBusy',
          })
        const {
          rows: [row],
        } = await connection.query<{ state: unknown }>(select, key)
        return await action(
          row ? identityState.parse(row.state) : {},
          async (value) => {
            await connection.query(
              `INSERT INTO vane_agent_identities (chain_id, market, owner, role, state)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (chain_id, market, owner, role) DO UPDATE SET state = excluded.state`,
              [...key, JSON.stringify(value)],
            )
          },
        )
      } finally {
        try {
          if (locked)
            await connection.query(
              'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
              [lock],
            )
          connection.release()
        } catch {
          // Closing a broken session also releases its advisory lock.
          connection.release(true)
        }
      }
    },
  }
}
