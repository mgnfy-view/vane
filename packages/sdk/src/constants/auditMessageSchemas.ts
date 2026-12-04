import { z } from 'zod'

const identity = {
  v: z.literal(1),
  uaid: z.string().trim().min(1),
  role: z.enum(['buyer', 'underwriter']),
}

/** Profile published at topic sequence 1. */
export const agentProfileSchema = z.strictObject({
  ...identity,
  kind: z.literal('profile'),
})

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
  ]),
  summary: z.string().trim().min(1),
  tx: z.string().min(1).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
})

/** Decision to publish after the profile. */
export type Decision = z.infer<typeof decisionSchema>

/** A profile or a decision in SDK representation. */
export type AuditMessage = AgentProfile | Decision

/** A public audit message decoded from compact JSON on Hedera. */
export const wireAuditMessageSchema = z.discriminatedUnion('kind', [
  agentProfileSchema,
  decisionSchema.extend({
    epoch: z
      .string()
      .regex(/^(0|[1-9]\d*)$/)
      .transform(BigInt),
    data: z.record(z.string(), z.json()).optional(),
  }),
])
