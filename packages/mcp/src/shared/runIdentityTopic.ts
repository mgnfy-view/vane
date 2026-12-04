import { z } from 'zod'

import { VaneError } from '@vane/sdk'
import {
  type AgentProfile,
  agentProfileSchema,
  decisionTopicMemo,
  encodeAuditMessage,
  type IdentityTopicClient,
  type IdentityTopicTransaction,
  parseDecisionTopicMemo,
} from '@vane/sdk/hcs'

import {
  type IdentityTopicOperation,
  identityTopicResultSchema,
} from './identityTopicOperation.js'

const transaction = z.object({ transactionId: z.string().min(1).optional() })

/** Native transaction IDs and confirmed outcomes in the private signer journal. */
export const identityTopicStateSchema = z.object({
  previousPointer: identityTopicResultSchema.shape.topicId.optional(),
  previousAgentId: z.string().optional(),
  prepare: transaction
    .extend({
      topicId: identityTopicResultSchema.shape.topicId.optional(),
    })
    .optional(),
  profile: transaction
    .extend({ payload: z.string(), ready: z.literal(true).optional() })
    .optional(),
  memo: transaction
    .extend({ text: z.string(), ready: z.literal(true).optional() })
    .optional(),
})

type TopicState = z.infer<typeof identityTopicStateSchema>
type SaveState = (state: TopicState) => Promise<void>

/** Run one stage using the durable journal held under the delegate's database lock. */
export async function runIdentityTopic(parameters: {
  readonly state: TopicState
  readonly operation: IdentityTopicOperation
  readonly open: () => Promise<IdentityTopicClient>
  readonly save: SaveState
}): Promise<{ readonly topicId: string }> {
  const { operation, state, open, save } = parameters
  const topicId = state.prepare?.topicId

  if (operation.action === 'prepare' && topicId) return { topicId }
  if (operation.action !== 'prepare' && !topicId) throw invalidOrder()

  const profileBytes =
    operation.action === 'profile'
      ? encodeAuditMessage(agentProfileSchema.parse(operation.profile))
      : undefined
  if (
    operation.action === 'profile' &&
    (operation.profile.previousTopic === topicId ||
      (state.previousPointer && !operation.profile.previousTopic) ||
      (state.previousAgentId &&
        operation.profile.agentId !== state.previousAgentId))
  ) {
    throw new VaneError('A replacement profile must link its previous topic.', {
      code: 'identityTopicConflict',
    })
  }
  const payload = profileBytes && new TextDecoder().decode(profileBytes)
  if (payload && state.profile && state.profile.payload !== payload) {
    throw new VaneError('This topic already has a different profile.', {
      code: 'identityTopicConflict',
    })
  }
  if (topicId && operation.action === 'profile' && state.profile?.ready)
    return { topicId }
  if (operation.action === 'memo' && !state.profile?.ready) throw invalidOrder()
  if (topicId && operation.action === 'memo' && state.memo?.ready)
    return { topicId }

  const native = await open()
  try {
    if (!topicId) return { topicId: await prepare(native, state, save) }
    if (profileBytes && payload) {
      await publishProfile(native, state, save, topicId, profileBytes, payload)
    } else {
      await publishMemo(native, state, save, topicId)
    }
    return { topicId }
  } finally {
    native.close()
  }
}

async function prepare(
  native: IdentityTopicClient,
  state: TopicState,
  save: SaveState,
) {
  requirePreviousPointer(native.accountMemo, state.previousPointer)
  const receipt = await submit(
    native,
    state.prepare?.transactionId,
    { action: 'prepare' },
    (transactionId) =>
      save({
        ...state,
        prepare: transactionId === undefined ? {} : { transactionId },
      }),
  )
  const topicId = identityTopicResultSchema.shape.topicId.parse(receipt.topicId)
  await save({
    ...state,
    prepare: { transactionId: receipt.transactionId, topicId },
  })
  return topicId
}

async function publishProfile(
  native: IdentityTopicClient,
  state: TopicState,
  save: SaveState,
  topicId: string,
  bytes: Uint8Array,
  payload: string,
) {
  const sequence = await native.topicSequence(topicId)
  if (sequence === undefined) {
    throw new VaneError(
      'The identity topic submit key does not match the delegate.',
      {
        code: 'identityTopicConflict',
      },
    )
  }

  const receipt =
    sequence === 0n
      ? await submit(
          native,
          state.profile?.transactionId,
          { action: 'profile', topicId, bytes },
          (transactionId) =>
            save({ ...state, profile: { payload, transactionId } }),
        )
      : undefined
  if (receipt?.sequence !== undefined && receipt.sequence !== 1n) {
    throw new VaneError('Hedera confirmed the profile outside sequence 1.', {
      code: 'identityTopicConflict',
    })
  }
  if (receipt?.sequence !== 1n)
    await verifyInitialProfile(native, topicId, payload)

  await save({
    ...state,
    profile: {
      payload,
      transactionId: receipt?.transactionId ?? state.profile?.transactionId,
      ready: true,
    },
  })
}

async function verifyInitialProfile(
  native: IdentityTopicClient,
  topicId: string,
  payload: string,
) {
  const initial = await native.readProfile(topicId)
  if (initial.status === 'settingUp') throw pending()
  if (profilePayload(initial.profile) !== payload) {
    throw new VaneError('Sequence 1 contains a different agent profile.', {
      code: 'identityTopicConflict',
    })
  }
}

async function publishMemo(
  native: IdentityTopicClient,
  state: TopicState,
  save: SaveState,
  topicId: string,
) {
  const text = decisionTopicMemo(topicId, native.accountMemo)
  const existing = state.memo
  if (text === native.accountMemo) {
    await save({ ...state, memo: { ...existing, text, ready: true } })
    return
  }
  requirePreviousPointer(native.accountMemo, state.previousPointer)
  if (existing?.transactionId && existing.text !== text) {
    throw new VaneError(
      'The account memo changed while publication was pending.',
      {
        code: 'identityTopicConflict',
      },
    )
  }
  const receipt = await submit(
    native,
    existing?.transactionId,
    { action: 'memo', memo: text },
    (transactionId) => save({ ...state, memo: { text, transactionId } }),
  )
  await save({
    ...state,
    memo: { text, transactionId: receipt.transactionId, ready: true },
  })
}

async function submit(
  native: IdentityTopicClient,
  existingId: string | undefined,
  transaction: IdentityTopicTransaction,
  saveId: (id: string | undefined) => Promise<void>,
) {
  const transactionId = existingId ?? native.transactionId()
  if (!existingId) await saveId(transactionId)
  const receipt = await native.confirm(
    transactionId,
    transaction,
    existingId !== undefined,
  )
  if (receipt.status === 'inactive') await saveId(undefined)
  if (receipt.status !== 'confirmed') throw pending()
  return { ...receipt, transactionId }
}

function profilePayload(profile: AgentProfile) {
  return new TextDecoder().decode(
    encodeAuditMessage(agentProfileSchema.parse(profile)),
  )
}

function requirePreviousPointer(memo: string, previous: string | undefined) {
  if (parseDecisionTopicMemo(memo) !== previous) {
    throw new VaneError(
      'The account memo points to a different decision topic.',
      {
        code: 'identityTopicConflict',
      },
    )
  }
}

function invalidOrder() {
  return new VaneError('Complete the previous identity topic stage first.', {
    code: 'identityTopicOrder',
  })
}

function pending() {
  return new VaneError(
    'The identity topic operation is pending. Retry the same attempt.',
    {
      code: 'identityTopicPending',
    },
  )
}
