import { type Address } from 'viem'

import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildTransferHbar. */
export type BuildTransferHbarParameters = {
  /** Transfer recipient. */
  readonly recipient: Address
  /** HBAR amount in relay weibars. */
  readonly valueWeibar: bigint
}

/** Encoded call and its gas limit. */
export type BuildTransferHbarReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildTransferHbarErrorType = Error

// ==================== Action ====================

/**
 * Build a native HBAR transfer.
 * @example buildTransferHbar(client, parameters)
 */
export function buildTransferHbar(
  client: VaneClient,
  parameters: BuildTransferHbarParameters,
): BuildTransferHbarReturnType {
  const { recipient, valueWeibar } = parameters

  if (valueWeibar <= 0n || valueWeibar % 10_000_000_000n !== 0n)
    throw new RangeError('Use positive whole tinybars expressed in weibars')
  return buildCall(client, 'transferHbar', recipient, '0x', 0n, valueWeibar)
}
