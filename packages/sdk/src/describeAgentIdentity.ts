import { decodeFunctionData, encodeFunctionData } from 'viem'

import {
  agentIdentityAbi,
  agentIdentityRoles,
} from './constants/agentIdentity.js'
import { hederaTestnet, vaneLocal } from './constants/networks.js'
import { decodeAgentIdentityUri } from './decodeAgentIdentityUri.js'
import { type SignRequest } from './signRequest.js'
import { type Call } from './types.js'

type AgentIdentityDescription = {
  action: 'registerAgentIdentity' | 'updateAgentIdentity'
  summary: string
}

/** Describe a call to the canonical identity registry for owner approval. */
export function describeAgentIdentity(
  call: Call,
  chainId: number,
  request?: SignRequest,
): AgentIdentityDescription | undefined {
  if (
    (chainId !== hederaTestnet.id && chainId !== vaneLocal.id) ||
    (request && request.chainId !== chainId) ||
    ('chainId' in call && call.chainId !== chainId) ||
    call.value !== 0n
  )
    return undefined

  try {
    const decoded = decodeFunctionData({
      abi: agentIdentityAbi,
      data: call.data,
    })
    const { functionName, args } = decoded
    if (functionName !== 'register' && functionName !== 'setAgentURI')
      return undefined
    const canonical = encodeFunctionData({ abi: agentIdentityAbi, ...decoded })
    if (canonical.toLowerCase() !== call.data.toLowerCase()) return undefined
    const identity = decodeAgentIdentityUri(
      functionName === 'register' ? args[0] : args[1],
    )
    if (!identity || (identity.chainId ?? hederaTestnet.id) !== chainId)
      return undefined

    const isBuyer = identity.role === 'buyer'
    const { name } = agentIdentityRoles[identity.role]
    const details = `Role ${identity.role}. ${isBuyer ? 'Policy wallet' : 'Underwriter vault'} ${identity.account}. Decision topic ${identity.topicId}. Delegate ${identity.delegate}. MCP endpoint ${identity.mcpUrl}.`
    return functionName === 'register'
      ? {
          action: 'registerAgentIdentity',
          summary: `Register an ERC-8004 identity for ${name}. ${details}`,
        }
      : {
          action: 'updateAgentIdentity',
          summary: `Update ERC-8004 identity #${args[0]} for ${name}. ${details}`,
        }
  } catch {
    return undefined
  }
}
