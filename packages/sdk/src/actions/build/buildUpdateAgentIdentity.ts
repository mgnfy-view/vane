import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildAgentIdentityCall } from '../../utils/buildAgentIdentityCall.js'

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
