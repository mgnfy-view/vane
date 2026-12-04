import { type Client, TopicMessageSubmitTransaction } from '@hiero-ledger/sdk'

import { type Decision } from '../constants/auditMessageSchemas.js'
import { VaneError } from '../errors/VaneError.js'

/** Audit message and its destination. */
export type LogDecisionParameters = {
  /** Hedera decision topic ID. */
  readonly topicId: string
  /** Public audit message. */
  readonly message: Decision
}

/** Confirmed HCS submission details. */
export type LogDecisionReturnType = {
  /** Native Hedera transaction ID. */
  readonly transactionId: string
  /** One-based topic sequence number when provided by the receipt. */
  readonly sequence?: bigint
}

/** Invalid message, Hedera submission, or receipt failure. */
export type LogDecisionErrorType = Error

/**
 * Submit validated decision bytes and wait for their receipt.
 * @example await logDecision(client, { topicId, bytes: encodeDecision(message) })
 */
export async function logDecision(
  client: Client,
  parameters: { readonly topicId: string; readonly bytes: Uint8Array },
): Promise<LogDecisionReturnType> {
  const { topicId, bytes } = parameters
  try {
    const tx = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(bytes)
      .setMaxChunks(1)
      .execute(client)
    const receipt = await tx.getReceipt(client)
    const sequence = receipt.topicSequenceNumber?.toBigInt()
    return {
      transactionId: tx.transactionId.toString(),
      ...(sequence === undefined ? {} : { sequence }),
    }
  } catch (cause) {
    throw new VaneError(
      'Hedera could not confirm the decision message. Check the topic and UTF-8 message size.',
      {
        code: 'decisionSubmissionFailed',
        cause,
      },
    )
  }
}
