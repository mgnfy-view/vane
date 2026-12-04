import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildCreateVault. */
export type BuildCreateVaultParameters = {
  /** Pricer EVM address. */
  readonly pricer: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildCreateVaultReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildCreateVaultErrorType = Error

// ==================== Action ====================

/**
 * Build a nonpayable underwriter vault creation.
 * @example buildCreateVault(client, parameters)
 */
export function buildCreateVault(
  client: VaneClient,
  parameters: BuildCreateVaultParameters,
): BuildCreateVaultReturnType {
  const { pricer, expirySec } = parameters

  return buildCall(
    client,
    'createVault',
    client.deployment.market,
    encodeFunctionData({
      abi: abis.market,
      functionName: 'createVault',
      args: [pricer, expirySec],
    }),
  )
}
