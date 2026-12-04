import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildTransferUsdc. */
export type BuildTransferUsdcParameters = {
  /** Transfer recipient. */
  readonly recipient: Address
  /** Transfer or withdrawal in USDC base units. */
  readonly amountUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildTransferUsdcReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildTransferUsdcErrorType = Error

// ==================== Action ====================

/**
 * Build an ERC-20 USDC transfer.
 * @example buildTransferUsdc(client, parameters)
 */
export function buildTransferUsdc(
  client: VaneClient,
  parameters: BuildTransferUsdcParameters,
): BuildTransferUsdcReturnType {
  const { recipient, amountUsdc } = parameters

  return buildCall(
    client,
    'transferUsdc',
    client.deployment.usdc,
    encodeFunctionData({
      abi: abis.usdc,
      functionName: 'transfer',
      args: [recipient, amountUsdc],
    }),
  )
}
