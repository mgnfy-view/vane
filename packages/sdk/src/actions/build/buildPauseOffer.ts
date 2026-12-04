import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildPauseOffer. */
export type BuildPauseOfferParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Zero-based sale epoch. */
  readonly epoch: bigint
  /** Model price feed address. */
  readonly feed: Address
  /** Strike in USDC base units per cover unit. */
  readonly strikeUsdc: bigint
  /** Ceiling in USDC base units per cover unit. */
  readonly ceilingUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildPauseOfferReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildPauseOfferErrorType = Error

// ==================== Action ====================

/**
 * Build a pause for one vault offer.
 * @example buildPauseOffer(client, parameters)
 */
export function buildPauseOffer(
  client: VaneClient,
  parameters: BuildPauseOfferParameters,
): BuildPauseOfferReturnType {
  const { vault, epoch, feed, strikeUsdc, ceilingUsdc } = parameters

  return buildCall(
    client,
    'pauseOffer',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'pauseOffer',
      args: [epoch, feed, strikeUsdc, ceilingUsdc],
    }),
  )
}
