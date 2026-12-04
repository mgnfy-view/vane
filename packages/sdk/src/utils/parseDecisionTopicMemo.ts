import {
  decisionTopicMemoPrefix,
  hederaEntityIdSchema,
} from '../constants/decisionTopic.js'

/** Extract a valid decision topic ID from a Vane account memo. */
export function parseDecisionTopicMemo(memo: string): string | undefined {
  const [pointer] = memo.split('\n', 1)
  if (!pointer?.startsWith(decisionTopicMemoPrefix)) return undefined

  const parsed = hederaEntityIdSchema.safeParse(
    pointer.slice(decisionTopicMemoPrefix.length),
  )
  return parsed.success ? parsed.data : undefined
}
