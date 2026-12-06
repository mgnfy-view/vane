import { z } from 'zod'

import { hederaEntityIdSchema } from './decisionTopic.js'

export const localTopicSchema = z.templateLiteral(['local:', z.uuid()])

const identity = {
  v: z.literal(1),
  uaid: z.string().trim().min(1),
  role: z.enum(['buyer', 'underwriter']),
}

const decimal = z.string().regex(/^(0|[1-9]\d*)$/)
const maxAgentId = (1n << 256n) - 1n

/** Profile published at topic sequence 1. */
export const agentProfileSchema = z
  .strictObject({
    ...identity,
    kind: z.literal('profile'),
    agentId: decimal
      .max(78)
      .pipe(z.string().refine((value) => BigInt(value) <= maxAgentId))
      .optional(),
    previousTopic: z.union([hederaEntityIdSchema, localTopicSchema]).optional(),
    previousTopicClosedAt: decimal.optional(),
  })
  .refine(
    ({ agentId, previousTopic, previousTopicClosedAt }) =>
      previousTopic === undefined
        ? previousTopicClosedAt === undefined
        : agentId !== undefined && previousTopicClosedAt !== undefined,
    'A previous topic requires its closure time in Unix seconds and an agent ID.',
  )

/** Agent identity published before any decisions. */
export type AgentProfile = z.infer<typeof agentProfileSchema>

/** A decision supplied by the agent, with its epoch as a bigint. */
export const decisionSchema = z.strictObject({
  ...identity,
  epoch: z.bigint().nonnegative(),
  kind: z.enum([
    'buy',
    'skip',
    'proposal',
    'reprice',
    'pause',
    'settle',
    'review',
    'rejected',
    'usage',
    'guidance',
    'desk',
  ]),
  summary: z.string().trim().min(1),
  decisionKey: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  ref: decimal.optional(),
  errorCode: z.string().min(1).optional(),
  tx: z.string().min(1).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
})

/** Decision to publish after the profile. */
export type Decision = z.infer<typeof decisionSchema>

/** A profile or a decision in SDK representation. */
export type AuditMessage = AgentProfile | Decision

/** A decision decoded from its JSON wire representation. */
export const wireDecisionSchema = decisionSchema.extend({
  epoch: decimal.transform(BigInt),
  data: z.record(z.string(), z.json()).optional(),
})

/** A public audit message decoded from compact JSON on Hedera. */
export const wireAuditMessageSchema = z.discriminatedUnion('kind', [
  agentProfileSchema,
  wireDecisionSchema,
])
