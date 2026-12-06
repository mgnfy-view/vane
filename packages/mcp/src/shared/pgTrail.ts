import { type Pool } from 'pg'
import { type Address } from 'viem'

import {
  type DecisionTrail,
  decodeAuditMessage,
  encodeAuditMessage,
  localTopicSchema,
} from '@vane/sdk'

/** Read and append Anvil decision messages using the shared wire format. */
export function pgTrail(
  pool: Pool,
  nowSec: () => Promise<bigint>,
): DecisionTrail {
  return {
    async *read(topicId, { from, order = 'asc', signal } = {}) {
      const topic = localTopicSchema.parse(topicId)
      let cursor: string | undefined
      while (true) {
        signal?.throwIfAborted()
        const { rows } = await pool.query<{
          sequence: string
          consensus_sec: string
          message: unknown
        }>(
          `SELECT sequence, consensus_sec, message FROM vane_local_trail
           WHERE topic_id = $1 AND ($2::numeric IS NULL OR consensus_sec >= $2)
            AND ($3::bigint IS NULL OR sequence ${order === 'asc' ? '>' : '<'} $3)
           ORDER BY sequence ${order === 'asc' ? 'ASC' : 'DESC'} LIMIT 50`,
          [topic, from, cursor],
        )
        for (const row of rows) {
          signal?.throwIfAborted()
          cursor = row.sequence
          const sequence = BigInt(row.sequence)
          yield {
            sequence,
            timestamp: `${row.consensus_sec}.000000000`,
            message: decodeAuditMessage(
              new TextEncoder().encode(JSON.stringify(row.message)),
              sequence,
            ),
          }
        }
        if (rows.length < 50) return
      }
    },
    async append(topicId, message) {
      const topic = localTopicSchema.parse(topicId)
      const payload = new TextDecoder().decode(encodeAuditMessage(message))
      const connection = await pool.connect()
      try {
        await connection.query('BEGIN')
        await connection.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [topic],
        )
        const {
          rows: [profile],
        } = await connection.query<{
          message: { uaid: string; role: string }
        }>(
          'SELECT message FROM vane_local_trail WHERE topic_id = $1 AND sequence = 1',
          [topic],
        )
        if (
          profile &&
          (profile.message.uaid !== message.uaid ||
            profile.message.role !== message.role)
        )
          throw new Error('Decision identity does not match the local topic.')
        if (message.kind !== 'profile' && !profile)
          throw new Error('Set up the local topic before logging decisions.')

        const {
          rows: [entry],
        } = await connection.query<{ sequence: string }>(
          `SELECT sequence FROM vane_local_trail WHERE topic_id = $1 AND (
            ($2 = 'profile' AND sequence = 1) OR
            ($2 = message->>'kind' AND $3::text = message->>'tx') OR
            ($2 = message->>'kind' AND $5::text = message->>'decisionKey') OR
            ($2 = message->>'kind' AND $6::text = message->>'ref' AND $7::text = message->>'errorCode') OR
            ($2 = 'review' AND $2 = message->>'kind' AND $4 = message->>'epoch')
          ) LIMIT 1`,
          [
            topic,
            message.kind,
            'tx' in message ? message.tx : null,
            'epoch' in message ? message.epoch.toString() : null,
            'decisionKey' in message ? message.decisionKey : null,
            'ref' in message ? message.ref : null,
            'errorCode' in message ? message.errorCode : null,
          ],
        )
        if (entry) {
          await connection.query('COMMIT')
          return { sequence: BigInt(entry.sequence) }
        }

        const {
          rows: [result],
        } = await connection.query<{ sequence: string }>(
          `INSERT INTO vane_local_trail (topic_id, sequence, consensus_sec, message)
           SELECT $1, COALESCE(max(sequence), 0) + 1, $2, $3::jsonb
           FROM vane_local_trail WHERE topic_id = $1
           RETURNING sequence`,
          [topic, (await nowSec()).toString(), payload],
        )
        if (!result) throw new Error('Local decision was not saved.')
        await connection.query('COMMIT')
        return { sequence: BigInt(result.sequence) }
      } catch (error) {
        await connection.query('ROLLBACK')
        throw error
      } finally {
        connection.release()
      }
    },
  }
}

/** Resolve current local topics by deployment and optional delegate address. */
export async function readLocalTopics(
  pool: Pool,
  { market, agent }: { market: Address; agent?: string },
): Promise<{ topicId: string; agent: string }[]> {
  const { rows } = await pool.query<{ topic_id: string; delegate: string }>(
    `SELECT state->'current'->>'topicId' AS topic_id,
            lower(state->'current'->>'delegate') AS delegate
       FROM vane_agent_identities WHERE chain_id = 31337 AND market = $1
            AND state->'current' IS NOT NULL`,
    [market.toLowerCase()],
  )
  return rows
    .filter(({ delegate }) => !agent || delegate === agent.toLowerCase())
    .map(({ topic_id, delegate }) => ({
      topicId: localTopicSchema.parse(topic_id),
      agent: delegate,
    }))
}
