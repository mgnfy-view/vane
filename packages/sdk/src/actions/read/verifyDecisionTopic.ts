import { type MirrorClient } from '../../makeMirror.js'

/** Agent and candidate audit topic to check. */
export type VerifyDecisionTopicParameters = {
  /** Native Hedera account ID or EVM account address. */
  readonly agent: string
  /** Native topic ID read from the memo. */
  readonly topicId: string
}

/** Whether the topic is indexed and its submit key matches the agent's key. */
export type VerifyDecisionTopicReturnType = boolean

/** Mirror Node or response validation failure. */
export type VerifyDecisionTopicErrorType = Error

/**
 * Confirm a public audit topic uses the same simple submit key as its agent.
 * @example await verifyDecisionTopic(mirror, { agent, topicId })
 */
export async function verifyDecisionTopic(
  mirror: MirrorClient,
  parameters: VerifyDecisionTopicParameters,
): Promise<VerifyDecisionTopicReturnType> {
  const { agent, topicId } = parameters
  const [account, topic] = await Promise.all([
    mirror.accountInfo(agent),
    mirror.topicInfo(topicId),
  ])
  const accountKey = account?.key
  const submitKey = topic?.submit_key

  return Boolean(
    accountKey &&
      submitKey &&
      topic?.topic_id === topicId &&
      !topic.deleted &&
      accountKey._type !== 'ProtobufEncoded' &&
      accountKey._type === submitKey._type &&
      accountKey.key.toLowerCase() === submitKey.key.toLowerCase(),
  )
}
