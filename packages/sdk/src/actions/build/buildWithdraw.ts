import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildWithdraw. */
export type BuildWithdrawParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Transfer or withdrawal in USDC base units. */
  readonly amountUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildWithdrawReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildWithdrawErrorType = Error

// ==================== Action ====================

/**
 * Build a policy wallet withdrawal to its owner.
 * @example buildWithdraw(client, parameters)
 */
export function buildWithdraw(
  client: VaneClient,
  parameters: BuildWithdrawParameters,
): BuildWithdrawReturnType {
  const { wallet, amountUsdc } = parameters

  return buildCall(
    client,
    'withdraw',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'withdraw',
      args: [amountUsdc],
    }),
  )
}
