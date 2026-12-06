import { type PrivateKey } from '@hiero-ledger/sdk'
import { type Pool } from 'pg'
import { type Address } from 'viem'
import { z } from 'zod'

import {
  makeMirror,
  networks,
  readDecisionProfile,
  readVerifiedDecisionTopic,
} from '@vane/sdk'
import {
  createDecisionTopicClient,
  type Decision,
  encodeDecision,
  parseDecisionTopicMemo,
  wireDecisionSchema,
} from '@vane/sdk/hcs'

const topic = z.string().regex(/^\d+\.\d+\.\d+$/)

/** Private signer payload containing an expected topic and validated decision. */
export const decisionPublicationSchema = z.strictObject({
  topicId: topic,
  message: wireDecisionSchema,
})

/** A published native transaction and optional consensus sequence. */
export const decisionReceiptSchema = z.strictObject({
  transactionId: z.string().regex(/^\d+\.\d+\.\d+@\d+\.\d+$/),
  sequence: z.string().regex(/^\d+$/).optional(),
})

/** Publish through the delegate key and deduplicate chain outcomes and review lessons. */
export async function publishDecision(parameters: {
  readonly pool: Pool
  readonly delegateId: string
  readonly address: Address
  readonly agentKey: PrivateKey
  readonly topicId: string
  readonly message: Decision
}): Promise<z.output<typeof decisionReceiptSchema>> {
  const { pool, delegateId, address, agentKey, topicId, message } = parameters
  const payload = encodeDecision(message)
  const mirror = makeMirror(networks.testnet.mirrorUrl)
  const [topic, profile] = await Promise.all([
    readVerifiedDecisionTopic(mirror, { agent: address }),
    readDecisionProfile(mirror, { topicId }),
  ])
  if (
    topic.status !== 'verified' ||
    topic.topicId !== topicId ||
    profile.status !== 'ready' ||
    profile.profile.uaid !== message.uaid ||
    profile.profile.role !== message.role
  )
    throw new Error('The decision topic does not match the signing delegate.')

  const recordKey =
    message.kind === 'review'
      ? `review:${message.epoch}`
      : message.tx && /^0x[\da-f]{64}$/i.test(message.tx)
        ? `tx:${message.tx.toLowerCase()}`
        : message.ref && message.errorCode
          ? `error:${message.ref}:${message.errorCode}`
          : message.decisionKey
            ? `decision:${message.decisionKey}`
            : undefined
  const native = await createDecisionTopicClient(address, agentKey)
  try {
    const sequence = await native.topicSequence(topicId)
    if (
      parseDecisionTopicMemo(native.accountMemo) !== topicId ||
      sequence === undefined ||
      sequence === 0n
    )
      throw new Error(
        'The consensus topic does not match the signing delegate.',
      )

    const newId = native.transactionId()
    const key = [delegateId, topicId, recordKey]
    const entry = recordKey
      ? await reserve(pool, key, newId, payload)
      : undefined
    if (entry?.receipt) return decisionReceiptSchema.parse(entry.receipt)
    const transactionId = entry?.transaction_id ?? newId
    const result = await native.confirm(
      transactionId,
      { action: 'decision', topicId, bytes: entry?.payload ?? payload },
      transactionId !== newId,
    )
    if (result.status === 'inactive' && recordKey)
      await pool.query(
        'UPDATE vane_signer_audit SET transaction_id = NULL WHERE delegate_id = $1 AND topic_id = $2 AND record_key = $3 AND transaction_id = $4 AND receipt IS NULL',
        [...key, transactionId],
      )
    if (result.status !== 'confirmed')
      throw new Error('The HCS decision did not confirm.')
    const receipt = {
      transactionId,
      ...(result.sequence === undefined
        ? {}
        : { sequence: result.sequence.toString() }),
    }
    if (recordKey)
      await pool.query(
        'UPDATE vane_signer_audit SET receipt = $5 WHERE delegate_id = $1 AND topic_id = $2 AND record_key = $3 AND transaction_id = $4',
        [...key, transactionId, JSON.stringify(receipt)],
      )
    return receipt
  } finally {
    native.close()
  }
}

async function reserve(
  pool: Pool,
  key: (string | undefined)[],
  id: string,
  payload: Uint8Array,
) {
  const {
    rows: [entry],
  } = await pool.query<{
    receipt: unknown
    transaction_id: string
    payload: Buffer
  }>(
    `INSERT INTO vane_signer_audit (delegate_id, topic_id, record_key, transaction_id, payload)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (delegate_id, topic_id, record_key) DO UPDATE
       SET transaction_id = COALESCE(vane_signer_audit.transaction_id, EXCLUDED.transaction_id)
     RETURNING transaction_id, receipt, payload`,
    [...key, id, Buffer.from(payload)],
  )
  if (!entry) throw new Error('Could not reserve a decision transaction.')
  return entry
}
