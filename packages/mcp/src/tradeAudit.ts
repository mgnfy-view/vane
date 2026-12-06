import { createHash } from 'node:crypto'

import { type Hash } from 'viem'

import { type Decision } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import { verifiedTopic } from './playbooks/verifiedTopic.js'
import { recordAudit } from './recordAudit.js'

type Audit = Awaited<ReturnType<typeof recordAudit>>
type Trade = Pick<Decision, 'epoch' | 'summary' | 'data'> & {
  requestId?: string | undefined
  kind: 'buy' | 'reprice'
}

/** Record the rationale before the wallet write, then link its confirmed outcome. */
export async function executeAuditedTrade<T extends { transactionHash: Hash }>(
  runtime: Runtime,
  decision: Trade,
  write: () => Promise<T>,
): Promise<{ receipt: T; audit: Audit }> {
  const { requestId, ...message } = decision
  const original = await recordAudit(runtime, {
    ...message,
    ...(requestId && { decisionKey: decisionKey(message.kind, requestId) }),
  })
  let receipt: T
  try {
    receipt = await write()
  } catch (error) {
    const { code } = runtime.sdk.explain(error)
    if (code !== 'confirmationPending')
      await recordOutcome(runtime, decision, original, { errorCode: code })
    throw error
  }
  return {
    receipt,
    audit: await recordOutcome(runtime, decision, original, {
      tx: receipt.transactionHash,
    }),
  }
}

/** Recover the prior decision on a journal retry without publishing a new intent or submitting a trade. */
export async function reconcileTrade(
  runtime: Runtime,
  kind: Trade['kind'],
  requestId: string,
  tx: Hash,
  success: boolean,
): Promise<Audit> {
  try {
    const topic = await verifiedTopic(runtime)
    if (!topic || !runtime.decisionTrail) return { status: 'setupRequired' }
    const key = decisionKey(kind, requestId)
    for await (const entry of runtime.decisionTrail.read(topic.topicId, {
      order: 'desc',
      signal: AbortSignal.timeout(8000),
    })) {
      const { message } = entry
      if (
        message.kind !== kind ||
        message.decisionKey !== key ||
        message.uaid !== topic.uaid ||
        message.role !== topic.role
      )
        continue
      return recordOutcome(
        runtime,
        { kind, epoch: message.epoch },
        {
          status: 'recorded',
          topicId: topic.topicId,
          sequence: entry.sequence,
        },
        success ? { tx } : { errorCode: 'transactionReverted' },
      )
    }
  } catch {
    // A missing mirror receipt never changes the journal's transaction result.
  }
  return { status: 'unconfirmed' }
}

async function recordOutcome(
  runtime: Runtime,
  { kind, epoch }: Pick<Trade, 'kind' | 'epoch'>,
  original: Audit,
  outcome: { tx: Hash } | { errorCode: string },
): Promise<Audit> {
  if (original.status !== 'recorded') return original
  if (original.sequence === undefined) return { status: 'unconfirmed' }
  return recordAudit(
    runtime,
    {
      kind: 'errorCode' in outcome ? 'rejected' : kind,
      epoch,
      ref: original.sequence.toString(),
      summary:
        'errorCode' in outcome
          ? 'Transaction rejected.'
          : 'Transaction confirmed.',
      ...outcome,
    },
    original.topicId,
  )
}

// The public trail must not expose executable quote or journal IDs.
function decisionKey(kind: Trade['kind'], requestId: string) {
  return createHash('sha256').update(`${kind}:${requestId}`).digest('hex')
}
