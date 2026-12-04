import { encodeFunctionData } from 'viem'

import {
  agentIdentityAbi,
  agentIdentityRegistry,
} from '../constants/agentIdentity.js'
import { hederaTestnet } from '../constants/networks.js'
import { type VaneClient } from '../createVaneClient.js'
import { decodeAgentIdentityUri } from '../decodeAgentIdentityUri.js'
import { type UnsignedCall } from '../types.js'
import { buildCall } from './buildCall.js'

type Parameters =
  | { action: 'registerAgentIdentity'; agentUri: string }
  | { action: 'updateAgentIdentity'; agentId: bigint; agentUri: string }

/** Build a supported call to the canonical Testnet identity registry. */
export function buildAgentIdentityCall(
  client: VaneClient,
  parameters: Parameters,
): UnsignedCall {
  const { action, agentUri } = parameters
  if (client.chain.id !== hederaTestnet.id)
    throw new TypeError('Vane agent identities require Hedera Testnet')
  if (!decodeAgentIdentityUri(agentUri))
    throw new TypeError('Expected a canonical Vane agent identity URI')

  const data =
    action === 'registerAgentIdentity'
      ? encodeFunctionData({
          abi: agentIdentityAbi,
          functionName: 'register',
          args: [agentUri],
        })
      : encodeFunctionData({
          abi: agentIdentityAbi,
          functionName: 'setAgentURI',
          args: [parameters.agentId, agentUri],
        })

  // The registry stores the ASCII URI on-chain, so budget for fresh storage words.
  const uriGas = 24_000n * BigInt(Math.ceil(agentUri.length / 32))
  return buildCall(client, action, agentIdentityRegistry, data, uriGas)
}
