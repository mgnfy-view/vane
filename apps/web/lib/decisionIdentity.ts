import { type AgentProfile } from '@vane/sdk'

export type DecisionIdentity = {
  readonly agent: string
  readonly source: 'HCS' | 'Local trail'
  readonly topicId?: string
  readonly verified: boolean
  readonly role?: AgentProfile['role']
  readonly agentId?: string
}

/** Only the topic profile can supply a registration number. */
export function identityFromProfile(
  topic: Omit<DecisionIdentity, 'role' | 'agentId'>,
  profile?: AgentProfile,
): DecisionIdentity {
  return {
    ...topic,
    ...(profile && { role: profile.role }),
    ...(profile?.agentId !== undefined && { agentId: profile.agentId }),
  }
}
