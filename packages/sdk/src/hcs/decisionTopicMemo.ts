import {
  decisionTopicMemoPrefix,
  hederaEntityIdSchema,
} from '../constants/decisionTopic.js'
import { parseDecisionTopicMemo } from '../utils/parseDecisionTopicMemo.js'

/** Put the Vane pointer first and preserve any unrelated account memo text. */
export function decisionTopicMemo(topicId: string, existing = ''): string {
  const pointer = `${decisionTopicMemoPrefix}${hederaEntityIdSchema.parse(topicId)}`
  const [, ...rest] = existing.split('\n')
  const memo = parseDecisionTopicMemo(existing)
    ? [pointer, ...rest].join('\n')
    : existing
      ? `${pointer}\n${existing}`
      : pointer

  if (new TextEncoder().encode(memo).length > 100)
    throw new RangeError('The account memo exceeds 100 UTF-8 bytes.')

  return memo
}
