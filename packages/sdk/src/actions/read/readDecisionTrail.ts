import { type AuditMessage } from '../../constants/auditMessageSchemas.js'
import { type MirrorClient, type MirrorPageOptions } from '../../makeMirror.js'
import { decodeMirrorAuditMessage } from '../../utils/decodeMirrorAuditMessage.js'

/** Topic and optional inclusive timestamp cursor. */
export type ReadDecisionTrailParameters = MirrorPageOptions & {
  /** Native Hedera topic ID. */
  readonly topicId: string
}

/** Validated profile or decision with its consensus order. */
export type DecisionTrailEntry = {
  /** One-based message sequence. */
  readonly sequence: bigint
  /** Consensus timestamp in seconds.nanoseconds. */
  readonly timestamp: string
  /** The validated message. */
  readonly message: AuditMessage
}

/** An ordered, validated stream of topic messages. */
export type ReadDecisionTrailReturnType = AsyncGenerator<DecisionTrailEntry>

/** Mirror Node, encoding, or message validation failure. */
export type ReadDecisionTrailErrorType = Error

/**
 * Read the public profile and decisions, validating bodies and sequence roles.
 * @example for await (const entry of readDecisionTrail(mirror, { topicId })) console.log(entry.message)
 */
export async function* readDecisionTrail(
  mirror: MirrorClient,
  parameters: ReadDecisionTrailParameters,
): ReadDecisionTrailReturnType {
  const { topicId, ...options } = parameters
  let first = true
  for await (const entry of mirror.topicMessages(topicId, options)) {
    if (entry.topic_id !== topicId)
      throw new TypeError(
        'Mirror Node returned a message from a different topic.',
      )

    const sequence = entry.sequence_number
    if (
      first &&
      options.from === undefined &&
      options.order !== 'desc' &&
      sequence !== 1n
    ) {
      throw new TypeError('The audit trail is missing its initial profile.')
    }
    first = false
    yield {
      sequence,
      timestamp: entry.consensus_timestamp,
      message: decodeMirrorAuditMessage(entry),
    }
  }
}
