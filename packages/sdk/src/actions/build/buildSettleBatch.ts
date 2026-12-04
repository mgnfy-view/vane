import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxSettlementBatch } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildSettleBatch. */
export type BuildSettleBatchParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Zero-based sale epoch. */
  readonly epoch: bigint
  /** Maximum number of settlement slots. */
  readonly limit: bigint
}

/** Encoded call and its gas limit. */
export type BuildSettleBatchReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSettleBatchErrorType = Error

// ==================== Action ====================

/**
 * Build a bounded settlement batch.
 * @example buildSettleBatch(client, parameters)
 */
export function buildSettleBatch(
  client: VaneClient,
  parameters: BuildSettleBatchParameters,
): BuildSettleBatchReturnType {
  const { vault, epoch, limit } = parameters

  if (limit < 1n || limit > maxSettlementBatch)
    throw new RangeError(`Settlement limit must be 1–${maxSettlementBatch}`)
  return buildCall(
    client,
    'settleBatch',
    client.deployment.market,
    encodeFunctionData({
      abi: abis.market,
      functionName: 'settleBatch',
      args: [vault, epoch, limit],
    }),
    250_000n * limit,
  )
}
