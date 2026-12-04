import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildSetAgent. */
export type BuildSetAgentParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Buyer agent EVM address. */
  readonly agent: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildSetAgentReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetAgentErrorType = Error

// ==================== Action ====================

/**
 * Build an update to the wallet buyer agent.
 * @example buildSetAgent(client, parameters)
 */
export function buildSetAgent(
  client: VaneClient,
  parameters: BuildSetAgentParameters,
): BuildSetAgentReturnType {
  const { wallet, agent, expirySec } = parameters

  return buildCall(
    client,
    'setAgent',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'setAgent',
      args: [agent, expirySec],
    }),
  )
}
