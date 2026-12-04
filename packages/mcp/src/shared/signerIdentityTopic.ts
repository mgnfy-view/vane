import { type PrivateKey } from '@hiero-ledger/sdk'
import { type Pool } from 'pg'
import { type Address } from 'viem'

import { VaneError } from '@vane/sdk'
import { agentProfileSchema, createIdentityTopicClient } from '@vane/sdk/hcs'

import { type IdentityTopicOperation } from './identityTopicOperation.js'
import {
  identityTopicStateSchema,
  runIdentityTopic,
} from './runIdentityTopic.js'

/** Handle a private identity operation with a PostgreSQL lock for the signer account. */
export async function signerIdentityTopic(parameters: {
  readonly pool: Pool
  readonly delegateId: string
  readonly address: Address
  readonly agentKey: PrivateKey
  readonly operation: IdentityTopicOperation
}): Promise<{ readonly topicId: string }> {
  const { pool, delegateId, address, agentKey, operation } = parameters
  const signer = address.toLowerCase()
  const lockKey = `vane:identity:${signer}`
  const { attemptId } = operation
  const connection = await pool.connect()

  try {
    const {
      rows: [entry],
    } = await connection.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [lockKey],
    )
    if (!entry?.locked)
      throw new VaneError('An identity topic operation is already running.', {
        code: 'identityTopicPending',
      })

    const {
      rows: [existing],
    } = await connection.query<{ state: unknown }>(
      'SELECT state FROM vane_signer_identity_topics WHERE attempt_id = $1 AND delegate_id = $2 AND signer_address = $3',
      [attemptId, delegateId, signer],
    )
    let state = identityTopicStateSchema.parse(existing?.state ?? {})
    if (!existing) {
      if (operation.action !== 'prepare')
        throw new VaneError('Prepare this identity topic first.', {
          code: 'identityTopicOrder',
        })
      const {
        rows: [prior],
      } = await connection.query<{ state: unknown }>(
        `SELECT state FROM vane_signer_identity_topics
         WHERE delegate_id = $1 AND signer_address = $2
         ORDER BY generation DESC LIMIT 1`,
        [delegateId, signer],
      )
      if (prior) {
        const previous = identityTopicStateSchema.parse(prior.state)
        if (
          !previous.memo?.ready ||
          !previous.prepare?.topicId ||
          !previous.profile?.ready
        ) {
          throw new VaneError(
            'Finish the previous identity topic attempt first.',
            {
              code: 'identityTopicConflict',
            },
          )
        }
        const profile = agentProfileSchema.parse(
          JSON.parse(previous.profile.payload),
        )
        state = {
          previousPointer: previous.prepare.topicId,
          previousAgentId: profile.agentId,
        }
      }
      await connection.query(
        `INSERT INTO vane_signer_identity_topics (attempt_id, delegate_id, signer_address, state)
         VALUES ($1, $2, $3, $4)`,
        [attemptId, delegateId, signer, JSON.stringify(state)],
      )
    }

    return await runIdentityTopic({
      state,
      operation,
      open: () =>
        createIdentityTopicClient(address, agentKey, operation.action),
      async save(next) {
        // A session lock spans these commits so the pending ID survives a crash.
        await connection.query(
          `UPDATE vane_signer_identity_topics SET state = $4
           WHERE attempt_id = $1 AND delegate_id = $2 AND signer_address = $3`,
          [attemptId, delegateId, signer, JSON.stringify(next)],
        )
      },
    })
  } finally {
    try {
      await connection.query(
        'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
        [lockKey],
      )
      connection.release()
    } catch {
      connection.release(true)
    }
  }
}
