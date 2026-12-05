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
    sdk: { mirror },
    signer,
    role,
  } = runtime
  if (!agentIdentity || !mirror || !signer || role === 'readonly')
    return undefined
  const identity = await agentIdentity.status()
  if (
    !('registry' in identity) ||
    !identity.agentId ||
    !identity.delegate ||
    !isAddressEqual(identity.delegate, signer)
  )
    return undefined
  const topicId = await readDecisionTopic(mirror, { agent: signer })
  if (!topicId || topicId !== identity.topicId) return undefined
  const uaid = `eip155:296:${agentIdentityRegistry}:${identity.agentId}`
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
