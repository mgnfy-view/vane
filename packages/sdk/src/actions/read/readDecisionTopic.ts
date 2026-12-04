import { type MirrorClient } from '../../makeMirror.js'
import { parseDecisionTopicMemo } from '../../utils/parseDecisionTopicMemo.js'

/** Agent whose published topic should be read. */
export type ReadDecisionTopicParameters = {
  /** Native Hedera account ID or EVM account address. */
  readonly agent: string
}

/** Published topic ID, if the Mirror Node has indexed a valid memo. */
export type ReadDecisionTopicReturnType = string | undefined

/** Mirror Node or response validation failure. */
export type ReadDecisionTopicErrorType = Error

/**
 * Discover an agent's decision topic from its public account memo.
 * @example await readDecisionTopic(mirror, { agent: '0.0.1234' })
 */
export async function readDecisionTopic(
  mirror: MirrorClient,
  parameters: ReadDecisionTopicParameters,
): Promise<ReadDecisionTopicReturnType> {
  const { agent } = parameters
  const account = await mirror.accountInfo(agent)
  return account ? parseDecisionTopicMemo(account.memo) : undefined
}
