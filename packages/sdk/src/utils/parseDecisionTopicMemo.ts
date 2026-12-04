import {
  decisionTopicMemoPrefix,
  hederaEntityIdSchema,
} from '../constants/decisionTopic.js'

/** Extract a valid decision topic ID from a Vane account memo. */
export function parseDecisionTopicMemo(memo: string): string | undefined {
  if (!memo.startsWith(decisionTopicMemoPrefix)) return undefined

  const parsed = hederaEntityIdSchema.safeParse(
    memo.slice(decisionTopicMemoPrefix.length),
  )
  return parsed.success ? parsed.data : undefined
}
