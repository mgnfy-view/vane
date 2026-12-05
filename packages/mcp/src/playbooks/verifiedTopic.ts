import { isAddressEqual } from 'viem'

import {
  agentIdentityRegistry,
  readDecisionProfile,
  readVerifiedDecisionTopic,
} from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'

/** Resolve the authenticated role's indexed profile and verify the current delegate's topic. */
export async function verifiedTopic(
  runtime: Runtime,
): Promise<
  { topicId: string; uaid: string; role: 'buyer' | 'underwriter' } | undefined
> {
  const {
    agentIdentity,
    sdk: { mirror, client },
    decisionTrail,
    signer,
    role,
  } = runtime
  if (!agentIdentity || !signer || role === 'readonly') return undefined
  const identity = await agentIdentity.status()
  if (
    !('agentId' in identity) ||
    !identity.agentId ||
    !identity.delegate ||
    !identity.topicId ||
    !isAddressEqual(identity.delegate, signer)
  )
    return undefined
  const uaid = `eip155:${client.chain.id}:${agentIdentityRegistry}:${identity.agentId}`
  if (client.network === 'local') {
    const entries = decisionTrail?.read(identity.topicId)
    const first = await entries?.next()
    await entries?.return(undefined)
    const profile = first?.value?.message
    return profile?.kind === 'profile' &&
      profile.uaid === uaid &&
      profile.role === role &&
      profile.agentId === identity.agentId
      ? { topicId: identity.topicId, uaid, role }
      : undefined
  }
  if (!mirror) return undefined
  const topic = await readVerifiedDecisionTopic(mirror, { agent: signer })
  if (topic.status !== 'verified' || topic.topicId !== identity.topicId)
    return undefined
  const { topicId } = topic
  const recorded = await readDecisionProfile(mirror, { topicId })
  if (
    recorded.status !== 'ready' ||
    recorded.profile.uaid !== uaid ||
    recorded.profile.role !== role ||
    recorded.profile.agentId !== identity.agentId
  )
    return undefined

  return { topicId, uaid, role }
}
