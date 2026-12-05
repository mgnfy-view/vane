import { type ReadDecisionProfileReturnType } from '../actions/read/readDecisionProfile.js'
import {
  type AgentProfile,
  agentProfileSchema,
} from '../constants/auditMessageSchemas.js'
import { VaneError } from '../errors/VaneError.js'
import { encodeAuditMessage } from '../utils/encodeAuditMessage.js'

// ==================== Types ====================

/** Browser and native Hedera operations scoped to one agent account. */
export type DecisionSetupClient = {
  /** Canonical native testnet account ID. */
  readonly accountId: string
  /** Read the agent's current decision topic pointer from consensus. */
  readonly readConfirmedTopic: () => Promise<string | undefined>
  /** Page over successful topic creations by this agent, newest first. */
  readonly createdTopics: () => AsyncIterable<string>
  /** Read the message count when this agent's submit key matches. */
  readonly topicSequence: (topicId: string) => Promise<bigint | undefined>
  /** Read the initial profile once the Mirror Node has indexed it. */
  readonly readProfile: (
    topicId: string,
  ) => Promise<ReadDecisionProfileReturnType>
  /** Create a restricted HCS topic and return its confirmed ID. */
  readonly createDecisionTopic: () => Promise<string>
  /** Publish the topic pointer in the agent account memo. */
  readonly writeDecisionTopicMemo: (topicId: string) => Promise<void>
  /** Post the initial profile and return its one-based sequence. */
  readonly postProfile: (
    topicId: string,
    profileBytes: Uint8Array,
  ) => Promise<bigint>
}

/** Profile used if a topic needs its first message. */
export type SetupDecisionTopicParameters = {
  /** Agent profile to publish at sequence 1. */
  readonly profile: AgentProfile
}

/** The agent's topic and whether its first message has been confirmed. */
export type SetupDecisionTopicReturnType = {
  /** Canonical topic ID recorded in the account memo. */
  readonly topicId: string
  /** Whether an existing topic was reused or recovered. */
  readonly reused: boolean
  /** Whether the profile is verified or still pending on the Mirror Node. */
  readonly status: 'ready' | 'settingUp'
}

/** Setup validation or Hedera failure. */
export type SetupDecisionTopicErrorType = Error

// ==================== Constants ====================

const setupInFlight = new Map<string, Promise<SetupDecisionTopicReturnType>>()

// ==================== Action ====================

/**
 * Resume through Hedera's account memo and topic history, with one setup in flight per agent.
 * @example await setupDecisionTopic(client, { profile })
 */
export async function setupDecisionTopic(
  client: DecisionSetupClient,
  parameters: SetupDecisionTopicParameters,
): Promise<SetupDecisionTopicReturnType> {
  const { profile } = parameters
  const { accountId } = client
  const existing = setupInFlight.get(accountId)
  if (existing) return existing

  const profileBytes = encodeAuditMessage(agentProfileSchema.parse(profile))
  const pending = resumeSetup(client, profileBytes)
  setupInFlight.set(accountId, pending)
  try {
    return await pending
  } finally {
    setupInFlight.delete(accountId)
  }
}

// ==================== Internal helpers ====================

async function resumeSetup(
  client: DecisionSetupClient,
  profileBytes: Uint8Array,
): Promise<SetupDecisionTopicReturnType> {
  const published = await client.readConfirmedTopic()
  const existing = published
    ? { topicId: published, sequence: await client.topicSequence(published) }
    : await findCreatedTopic(client)

  if (!existing) {
    const topicId = await client.createDecisionTopic()
    await client.writeDecisionTopicMemo(topicId)
    await publishProfile(client, topicId, profileBytes)
    return { topicId, reused: false, status: 'ready' }
  }

  const { topicId, sequence } = existing
  if (sequence === undefined) {
    throw new VaneError(
      'The topic in the agent account memo does not have the expected submit key.',
      {
        code: 'invalidDecisionTopic',
        data: { topicId },
      },
    )
  }

  const { status } = await client.readProfile(topicId)
  if (!published) await client.writeDecisionTopicMemo(topicId)
  if (status === 'ready' || sequence > 0n)
    return { topicId, reused: true, status }

  await publishProfile(client, topicId, profileBytes)
  return { topicId, reused: true, status: 'ready' }
}

async function findCreatedTopic(client: DecisionSetupClient) {
  for await (const topicId of client.createdTopics()) {
    const sequence = await client.topicSequence(topicId)
    if (sequence !== undefined) return { topicId, sequence }
  }
  return undefined
}

async function publishProfile(
  client: DecisionSetupClient,
  topicId: string,
  profileBytes: Uint8Array,
): Promise<void> {
  const sequence = await client.postProfile(topicId, profileBytes)
  if (sequence !== 1n) {
    throw new VaneError(
      'Hedera did not confirm the agent profile at sequence 1.',
      {
        code: 'invalidProfileSequence',
        data: { topicId, sequence },
      },
    )
  }
}
