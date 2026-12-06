import { type Decision, encodeAuditMessage, readDecisionTopic } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import { verifiedTopic } from './playbooks/verifiedTopic.js'

/** Publish a decision and report audit failure independently of the confirmed chain action. */
export async function recordAudit(
  runtime: Runtime,
  decision: Omit<Decision, 'v' | 'uaid' | 'role'>,
  expectedTopic?: string,
): Promise<
  | { status: 'disabled' | 'setupRequired' | 'unconfirmed' }
  | {
      status: 'recorded'
      topicId: string
      transactionId?: string
      sequence?: bigint
    }
> {
  const { audit, sdk } = runtime
  const append = runtime.decisionTrail?.append
  if (append) {
    try {
      const topic = await verifiedTopic(runtime)
      if (!topic || (expectedTopic && expectedTopic !== topic.topicId))
        return { status: 'setupRequired' }
      const { topicId, uaid, role } = topic
      const result = await append(
        topicId,
        fitMessage({
          v: 1,
          uaid,
          role,
          ...decision,
        }),
      )
      return { status: 'recorded', topicId, ...result }
    } catch {
      return { status: 'unconfirmed' }
    }
  }
  if (!audit || !sdk.mirror) return { status: 'disabled' }

  try {
    const topicId =
      audit.topicId ??
      (await readDecisionTopic(sdk.mirror, { agent: audit.accountId }))
    if (!topicId || (expectedTopic && expectedTopic !== topicId))
      return { status: 'setupRequired' }

    const message: Decision = {
      v: 1,
      uaid: audit.uaid,
      role: audit.role,
      ...decision,
    }
    const result = await audit.client.logDecision({
      topicId,
      message: fitMessage(message),
    })
    return { status: 'recorded', topicId, ...result }
  } catch {
    // An audit timeout must not turn a confirmed purchase into a retryable failure.
    return { status: 'unconfirmed' }
  }
}

function fitMessage(message: Decision): Decision {
  try {
    encodeAuditMessage(message)
    return message
  } catch (error) {
    if (!(error instanceof RangeError) || !message.data) throw error
    const { data: _data, ...compact } = message
    encodeAuditMessage(compact)
    return compact
  }
}
