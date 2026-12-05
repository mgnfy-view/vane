import {
  type MirrorAccountInfo,
  type MirrorClient,
  type MirrorTopicInfo,
} from '../../makeMirror.js'
import { parseDecisionTopicMemo } from '../../utils/parseDecisionTopicMemo.js'

export type ReadVerifiedDecisionTopicParameters = {
  readonly agent: string
  readonly signal?: AbortSignal
}
export type ReadVerifiedDecisionTopicReturnType =
  | { readonly status: 'unpublished' }
  | { readonly status: 'verified' | 'unverified'; readonly topicId: string }
export type ReadVerifiedDecisionTopicErrorType = Error

/** Discover the canonical topic and check its submit key against the same account snapshot. */
export async function readVerifiedDecisionTopic(
  mirror: MirrorClient,
  parameters: ReadVerifiedDecisionTopicParameters,
): Promise<ReadVerifiedDecisionTopicReturnType> {
  const { agent, signal } = parameters
  const account = await mirror.accountInfo(agent, signal)
  const topicId = account && parseDecisionTopicMemo(account.memo)
  if (!topicId) return { status: 'unpublished' }
  const topic = await mirror.topicInfo(topicId, signal)
  return matchesSubmitKey(account, topic, topicId)
    ? { status: 'verified', topicId }
    : { status: 'unverified', topicId }
}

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
  return matchesSubmitKey(account, topic, topicId)
}

function matchesSubmitKey(
  account: MirrorAccountInfo | undefined,
  topic: MirrorTopicInfo | undefined,
  topicId: string,
) {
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
