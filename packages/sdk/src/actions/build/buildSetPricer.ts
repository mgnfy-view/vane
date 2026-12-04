import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildSetPricer. */
export type BuildSetPricerParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Pricer EVM address. */
  readonly pricer: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildSetPricerReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetPricerErrorType = Error

// ==================== Action ====================

/**
 * Build an update to the vault pricer.
 * @example buildSetPricer(client, parameters)
 */
export function buildSetPricer(
  client: VaneClient,
  parameters: BuildSetPricerParameters,
): BuildSetPricerReturnType {
  const { vault, pricer, expirySec } = parameters

  return buildCall(
    client,
    'setPricer',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'setPricer',
      args: [pricer, expirySec],
    }),
  )
}
