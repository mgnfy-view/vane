import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildAgentIdentityCall } from '../../utils/buildAgentIdentityCall.js'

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
