import { encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildSettlePosition. */
export type BuildSettlePositionParameters = {
  /** Global cover position ID. */
  readonly id: bigint
}

/** Encoded call and its gas limit. */
export type BuildSettlePositionReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSettlePositionErrorType = Error

// ==================== Action ====================

/**
 * Build settlement for a single position.
 * @example buildSettlePosition(client, parameters)
 */
export function buildSettlePosition(
  client: VaneClient,
  parameters: BuildSettlePositionParameters,
): BuildSettlePositionReturnType {
  const { id } = parameters

  return buildCall(
    client,
    'settlePosition',
    client.deployment.market,
    encodeFunctionData({
      abi: abis.market,
      functionName: 'settlePosition',
      args: [id],
    }),
  )
}
