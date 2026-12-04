import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildReportPrice. */
export type BuildReportPriceParameters = {
  /** Model price feed address. */
  readonly feed: Address
  /** Price in USDC base units per million output tokens. */
  readonly priceUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildReportPriceReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildReportPriceErrorType = Error

// ==================== Action ====================

/**
 * Build a price feed checkpoint update.
 * @example buildReportPrice(client, parameters)
 */
export function buildReportPrice(
  client: VaneClient,
  parameters: BuildReportPriceParameters,
): BuildReportPriceReturnType {
  const { feed, priceUsdc } = parameters

  return buildCall(
    client,
    'reportPrice',
    feed,
    encodeFunctionData({
      abi: abis.feed,
      functionName: 'reportPrice',
      args: [priceUsdc],
    }),
  )
}
