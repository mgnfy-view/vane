import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

/** Inputs for buildPostPrice. */
export type BuildPostPriceParameters = {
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
  /** Premium in USDC base units per cover unit. */
  readonly premiumUsdc: bigint
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildPostPriceReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildPostPriceErrorType = Error

/**
 * Build an offer publication for a vault.
 * @example buildPostPrice(client, parameters)
 */
export function buildPostPrice(
  client: VaneClient,
  parameters: BuildPostPriceParameters,
): BuildPostPriceReturnType {
  const {
    vault,
    epoch,
    feed,
    strikeUsdc,
    ceilingUsdc,
    premiumUsdc,
    expirySec,
  } = parameters

  return buildCall(
    client,
    'postPrice',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'postPrice',
      args: [epoch, feed, strikeUsdc, ceilingUsdc, premiumUsdc, expirySec],
    }),
  )
}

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
