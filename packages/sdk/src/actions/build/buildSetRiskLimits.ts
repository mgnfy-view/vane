import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type RiskLimits, type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'
import { toSmallUint } from '../../utils/toSmallUint.js'

// ==================== Types ====================

/** Inputs for buildSetRiskLimits. */
export type BuildSetRiskLimitsParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Model price feed address. */
  readonly feed: Address
  /** New contract limits. */
  readonly limits: RiskLimits
}

/** Encoded call and its gas limit. */
export type BuildSetRiskLimitsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetRiskLimitsErrorType = Error

// ==================== Action ====================

/**
 * Build a vault risk limits update for one feed.
 * @example buildSetRiskLimits(client, parameters)
 */
export function buildSetRiskLimits(
  client: VaneClient,
  parameters: BuildSetRiskLimitsParameters,
): BuildSetRiskLimitsReturnType {
  const { vault, feed, limits } = parameters

  const terms = {
    ...limits,
    minPremiumRateBps: toSmallUint(limits.minPremiumRateBps, 16),
    maxIndexMoveBps: toSmallUint(limits.maxIndexMoveBps, 32),
  }
  return buildCall(
    client,
    'setRiskLimits',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'setRiskLimits',
      args: [feed, terms],
    }),
  )
}
