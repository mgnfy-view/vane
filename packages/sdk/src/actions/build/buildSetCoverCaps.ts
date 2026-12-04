import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxFeedsPerAction } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type CoverCap, type UnsignedCall } from '../../types.js'
import { assertCount } from '../../utils/assertCount.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildSetCoverCaps. */
export type BuildSetCoverCapsParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Explicit feed cover caps. */
  readonly caps: readonly CoverCap[]
}

/** Encoded call and its gas limit. */
export type BuildSetCoverCapsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetCoverCapsErrorType = Error

// ==================== Action ====================

/**
 * Build per-feed wallet cap overrides.
 * @example buildSetCoverCaps(client, parameters)
 */
export function buildSetCoverCaps(
  client: VaneClient,
  parameters: BuildSetCoverCapsParameters,
): BuildSetCoverCapsReturnType {
  const { wallet, caps } = parameters

  assertCount(caps.length, 1, maxFeedsPerAction, 'Cover caps')
  return buildCall(
    client,
    'setCoverCaps',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'setCoverCaps',
      args: [caps],
    }),
    60_000n * BigInt(caps.length),
  )
}
