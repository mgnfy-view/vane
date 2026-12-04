import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxFeedsPerAction } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { assertCount } from '../../utils/assertCount.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildClearCoverCaps. */
export type BuildClearCoverCapsParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Feed addresses whose caps should be cleared. */
  readonly feeds: readonly Address[]
}

/** Encoded call and its gas limit. */
export type BuildClearCoverCapsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildClearCoverCapsErrorType = Error

// ==================== Action ====================

/**
 * Build removal of per-feed wallet cap overrides.
 * @example buildClearCoverCaps(client, parameters)
 */
export function buildClearCoverCaps(
  client: VaneClient,
  parameters: BuildClearCoverCapsParameters,
): BuildClearCoverCapsReturnType {
  const { wallet, feeds } = parameters

  assertCount(feeds.length, 1, maxFeedsPerAction, 'Feeds')
  return buildCall(
    client,
    'clearCoverCaps',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'clearCoverCaps',
      args: [feeds],
    }),
    30_000n * BigInt(feeds.length),
  )
}
