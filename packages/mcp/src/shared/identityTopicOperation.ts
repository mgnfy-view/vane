import { z } from 'zod'

import { agentProfileSchema } from '@vane/sdk/hcs'

const attemptId = z.uuid()

/** Private signer operations limited to publishing an ERC-8004 identity topic. */
export const identityTopicOperationSchema = z.discriminatedUnion('action', [
  z.strictObject({ attemptId, action: z.literal('prepare') }),
  z.strictObject({
    attemptId,
    action: z.literal('profile'),
    profile: agentProfileSchema.refine(({ agentId }) => agentId !== undefined),
  }),
  z.strictObject({ attemptId, action: z.literal('memo') }),
])

/** A single operation on a delegate's durable identity attempt. */
export type IdentityTopicOperation = z.infer<
  typeof identityTopicOperationSchema
>

/** A canonical Hedera topic ID, with its requested operation confirmed. */
export const identityTopicResultSchema = z.strictObject({
  topicId: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),
})

/** Stable failure codes the private signer may return for identity operations. */
export const identityTopicErrorCodeSchema = z.enum([
  'identityDelegateUnfunded',
  'invalidAgentKey',
  'identityTopicConflict',
  'identityTopicOrder',
  'identityTopicPending',
])
