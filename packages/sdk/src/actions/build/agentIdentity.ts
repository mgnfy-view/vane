import { encodeFunctionData } from 'viem'

import {
  agentIdentityAbi,
  agentIdentityRegistry,
} from '../../constants/agentIdentity.js'
import { hederaTestnet, vaneLocal } from '../../constants/networks.js'
import { type VaneClient } from '../../createVaneClient.js'
import { decodeAgentIdentityUri } from '../../decodeAgentIdentityUri.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

/** Inputs for buildRegisterAgentIdentity. */
export type BuildRegisterAgentIdentityParameters = {
  /** Inline registration URI produced by encodeAgentIdentityUri. */
  readonly agentUri: string
}

/** Encoded registry call and its gas limit. */
export type BuildRegisterAgentIdentityReturnType = UnsignedCall

/** Encoding, invalid URI, or unsupported chain failure. */
export type BuildRegisterAgentIdentityErrorType = Error

/**
 * Build a Testnet registration that mints the identity to the transaction signer.
 * @example buildRegisterAgentIdentity(client, { agentUri })
 */
export function buildRegisterAgentIdentity(
  client: VaneClient,
  parameters: BuildRegisterAgentIdentityParameters,
): BuildRegisterAgentIdentityReturnType {
  const { agentUri } = parameters
  return buildAgentIdentityCall(client, {
    action: 'registerAgentIdentity',
    agentUri,
  })
}

/** Inputs for buildUpdateAgentIdentity. */
export type BuildUpdateAgentIdentityParameters = {
  /** ERC-721 token ID in the Testnet registry. */
  readonly agentId: bigint
  /** Replacement URI produced by encodeAgentIdentityUri. */
  readonly agentUri: string
}

/** Encoded registry call and its gas limit. */
export type BuildUpdateAgentIdentityReturnType = UnsignedCall

/** Encoding, invalid input, or unsupported chain failure. */
export type BuildUpdateAgentIdentityErrorType = Error

/**
 * Build a Testnet registration URI update for the supplied identity token.
 * @example buildUpdateAgentIdentity(client, { agentId, agentUri })
 */
export function buildUpdateAgentIdentity(
  client: VaneClient,
  parameters: BuildUpdateAgentIdentityParameters,
): BuildUpdateAgentIdentityReturnType {
  const { agentId, agentUri } = parameters
  return buildAgentIdentityCall(client, {
    action: 'updateAgentIdentity',
    agentId,
    agentUri,
  })
}

type Parameters =
  | { action: 'registerAgentIdentity'; agentUri: string }
  | { action: 'updateAgentIdentity'; agentId: bigint; agentUri: string }

/** Build a supported call to the canonical Testnet identity registry. */
function buildAgentIdentityCall(
  client: VaneClient,
  parameters: Parameters,
): UnsignedCall {
  const { action, agentUri } = parameters
  if (client.chain.id !== hederaTestnet.id && client.chain.id !== vaneLocal.id)
    throw new TypeError('Unsupported Vane agent identity network')
  const identity = decodeAgentIdentityUri(agentUri)
  if (!identity || (identity.chainId ?? hederaTestnet.id) !== client.chain.id)
    throw new TypeError(
      'Expected a canonical Vane agent identity URI for this network',
    )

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
