import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { units } from '../../constants/units.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type UnsignedCall } from '../../types.js'
import { buildCall } from '../../utils/buildCall.js'

/** Inputs for buildTransferHbar. */
export type BuildTransferHbarParameters = {
  /** Account that will send the native transfer. */
  readonly sender: Address
  /** Transfer recipient. */
  readonly recipient: Address
  /** Native amount in wei on Anvil or relay weibars on Hedera. */
  readonly valueWeibar: bigint
}

/** Encoded call and its gas limit. */
export type BuildTransferHbarReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildTransferHbarErrorType = Error

/**
 * Build a native currency transfer.
 * @example buildTransferHbar(client, parameters)
 */
export async function buildTransferHbar(
  client: VaneClient,
  parameters: BuildTransferHbarParameters,
): Promise<BuildTransferHbarReturnType> {
  const { sender, recipient, valueWeibar } = parameters

  if (valueWeibar <= 0n) throw new RangeError('Use a positive native amount')
  if (
    client.network === 'testnet' &&
    valueWeibar % units.weibarsPerTinybar !== 0n
  )
    throw new RangeError('Use whole tinybars expressed in weibars')
  const call = buildCall(
    client,
    'transferHbar',
    recipient,
    '0x',
    0n,
    valueWeibar,
  )
  if (client.network === 'local') return call

  // Funding a new EVM alias also pays for Hedera account creation.
  const gas = await client.publicClient
    .estimateGas({ account: sender, to: call.to, value: call.value })
    .then((estimate) => (estimate * 6n + 4n) / 5n)
    .catch(() => 800_000n)
  return { ...call, gas }
}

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
