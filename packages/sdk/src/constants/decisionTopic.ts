import { z } from 'zod'

/** Hedera entity ID in shard.realm.number form. */
export const hederaEntityIdSchema = z.string().regex(/^\d+\.\d+\.\d+$/)

/** Prefix used to publish a decision topic in the agent's native account memo. */
export const decisionTopicMemoPrefix = 'vane:decisions='

/** Exclusive maximum HCS audit message size in UTF-8 bytes. */
export const auditMessageLimitBytes = 1_024
