import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildClaimPayout. */
export type BuildClaimPayoutParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Original payout recipient. */
  readonly beneficiary: Address
}

/** Encoded call and its gas limit. */
export type BuildClaimPayoutReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildClaimPayoutErrorType = Error

// ==================== Action ====================

/**
 * Build a retry of a deferred payout.
 * @example buildClaimPayout(client, parameters)
 */
export function buildClaimPayout(
  client: VaneClient,
  parameters: BuildClaimPayoutParameters,
): BuildClaimPayoutReturnType {
  const { vault, beneficiary } = parameters

  return buildCall(
    client,
    'claimPayout',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'claimPayout',
      args: [beneficiary],
    }),
  )
}
