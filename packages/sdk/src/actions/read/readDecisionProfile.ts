import { type AgentProfile } from '../../constants/auditMessageSchemas.js'
import { type MirrorClient } from '../../makeMirror.js'
import { decodeMirrorAuditMessage } from '../../utils/decodeMirrorAuditMessage.js'

/** The decision topic whose first message identifies the agent. */
export type ReadDecisionProfileParameters = {
  /** Native Hedera topic ID. */
  readonly topicId: string
  readonly signal?: AbortSignal
}

/** Profile availability on the Mirror Node. */
export type ReadDecisionProfileReturnType =
  | {
      /** The first message has yet to appear on the Mirror Node. */
      readonly status: 'settingUp'
    }
  | {
      /** The first message contains a valid agent profile. */
      readonly status: 'ready'
      /** Profile published at sequence 1. */
      readonly profile: AgentProfile
    }

/** Mirror Node or invalid profile failure. */
export type ReadDecisionProfileErrorType = Error

/**
 * Read the agent profile, or report that it is still being set up.
 * @example await readDecisionProfile(mirror, { topicId })
 */
export async function readDecisionProfile(
  mirror: MirrorClient,
  parameters: ReadDecisionProfileParameters,
): Promise<ReadDecisionProfileReturnType> {
  const { topicId } = parameters
  const entry = await mirror.topicMessage(topicId, 1n, parameters.signal)
  if (!entry) return { status: 'settingUp' }

  if (entry.topic_id !== topicId || entry.sequence_number !== 1n) {
    throw new TypeError('The Mirror Node returned the wrong profile message.')
  }

  const profile = decodeMirrorAuditMessage(entry)
  if (profile.kind !== 'profile') {
    throw new TypeError('The topic does not start with an agent profile.')
  }
  return { status: 'ready', profile }
}
