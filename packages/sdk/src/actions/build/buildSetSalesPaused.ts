import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildSetSalesPaused. */
export type BuildSetSalesPausedParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Whether new sales should be paused. */
  readonly isPaused: boolean
}

/** Encoded call and its gas limit. */
export type BuildSetSalesPausedReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetSalesPausedErrorType = Error

// ==================== Action ====================

/**
 * Build a vault-wide sales pause or resume.
 * @example buildSetSalesPaused(client, parameters)
 */
export function buildSetSalesPaused(
  client: VaneClient,
  parameters: BuildSetSalesPausedParameters,
): BuildSetSalesPausedReturnType {
  const { vault, isPaused } = parameters

  return buildCall(
    client,
    'setSalesPaused',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'setSalesPaused',
      args: [isPaused],
    }),
  )
}
