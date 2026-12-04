import { type Address } from 'viem'

import { units } from '../../constants/units.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildTransferHbar. */
export type BuildTransferHbarParameters = {
  /** Transfer recipient. */
  readonly recipient: Address
  /** Native amount in wei on Anvil or relay weibars on Hedera. */
  readonly valueWeibar: bigint
}

/** Encoded call and its gas limit. */
export type BuildTransferHbarReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildTransferHbarErrorType = Error

// ==================== Action ====================

/**
 * Build a native currency transfer.
 * @example buildTransferHbar(client, parameters)
 */
export function buildTransferHbar(
  client: VaneClient,
  parameters: BuildTransferHbarParameters,
): BuildTransferHbarReturnType {
  const { recipient, valueWeibar } = parameters

  if (valueWeibar <= 0n) throw new RangeError('Use a positive native amount')
  if (
    client.network === 'testnet' &&
    valueWeibar % units.weibarsPerTinybar !== 0n
  )
    throw new RangeError('Use whole tinybars expressed in weibars')
  return buildCall(client, 'transferHbar', recipient, '0x', 0n, valueWeibar)
}
