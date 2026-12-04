import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxFeedsPerAction } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type CoverCap, type Limits, type UnsignedCall } from '../../types.js'
import { assertCount } from '../../utils/assertCount.js'
import { buildCall } from '../../utils/buildCall.js'
import { encodeWalletLimits } from '../../utils/encodeWalletLimits.js'

// ==================== Types ====================

/** Inputs for buildCreateWallet. */
export type BuildCreateWalletParameters = {
  /** Buyer agent EVM address. */
  readonly agent: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
  /** New contract limits. */
  readonly limits: Limits
  /** Explicit feed cover caps. */
  readonly caps?: readonly CoverCap[]
}

/** Encoded call and its gas limit. */
export type BuildCreateWalletReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildCreateWalletErrorType = Error

// ==================== Action ====================

/**
 * Build a nonpayable policy wallet creation.
 * @example buildCreateWallet(client, parameters)
 */
export function buildCreateWallet(
  client: VaneClient,
  parameters: BuildCreateWalletParameters,
): BuildCreateWalletReturnType {
  const { agent, expirySec, limits, caps = [] } = parameters

  assertCount(caps.length, 0, maxFeedsPerAction, 'Cover caps')
  return buildCall(
    client,
    'createWallet',
    client.deployment.factory,
    encodeFunctionData({
      abi: abis.factory,
      functionName: 'createWallet',
      args: [agent, expirySec, encodeWalletLimits(limits), caps],
    }),
    60_000n * BigInt(caps.length),
  )
}
