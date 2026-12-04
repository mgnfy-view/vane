import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type Limits, type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'
import { encodeWalletLimits } from '../../utils/encodeWalletLimits.js'

// ==================== Types ====================

/** Inputs for buildSetLimits. */
export type BuildSetLimitsParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** New contract limits. */
  readonly limits: Limits
}

/** Encoded call and its gas limit. */
export type BuildSetLimitsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetLimitsErrorType = Error

// ==================== Action ====================

/**
 * Build a wallet-wide limits update.
 * @example buildSetLimits(client, parameters)
 */
export function buildSetLimits(
  client: VaneClient,
  parameters: BuildSetLimitsParameters,
): BuildSetLimitsReturnType {
  const { wallet, limits } = parameters

  return buildCall(
    client,
    'setLimits',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'setLimits',
      args: [encodeWalletLimits(limits)],
    }),
  )
}
