import { isAddressEqual } from 'viem'

import {
  agentIdentityRegistry,
  readDecisionProfile,
  readDecisionTopic,
  verifyDecisionTopic,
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
  const topicId = await readDecisionTopic(mirror, { agent: signer })
  if (!topicId || topicId !== identity.topicId) return undefined
  const [verified, recorded] = await Promise.all([
    verifyDecisionTopic(mirror, { agent: signer, topicId }),
    readDecisionProfile(mirror, { topicId }),
  ])
  if (
    !verified ||
    recorded.status !== 'ready' ||
    recorded.profile.uaid !== uaid ||
    recorded.profile.role !== role ||
    recorded.profile.agentId !== identity.agentId
  )
    return undefined

  return { topicId, uaid, role }
}
