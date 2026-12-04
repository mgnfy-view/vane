import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildWithdrawUnlocked. */
export type BuildWithdrawUnlockedParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Transfer or withdrawal in USDC base units. */
  readonly amountUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildWithdrawUnlockedReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildWithdrawUnlockedErrorType = Error

// ==================== Action ====================

/**
 * Build an unlocked vault capital withdrawal to its owner.
 * @example buildWithdrawUnlocked(client, parameters)
 */
export function buildWithdrawUnlocked(
  client: VaneClient,
  parameters: BuildWithdrawUnlockedParameters,
): BuildWithdrawUnlockedReturnType {
  const { vault, amountUsdc } = parameters

  return buildCall(
    client,
    'withdrawUnlocked',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'withdrawUnlocked',
      args: [amountUsdc],
    }),
  )
}
