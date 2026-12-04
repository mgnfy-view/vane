import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxOrders } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type Order, type UnsignedCall } from '../../types.js'
import { assertCount } from '../../utils/assertCount.js'
import { buildCall } from '../../utils/buildCall.js'

// ==================== Types ====================

/** Inputs for buildBuyCover. */
export type BuildBuyCoverParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Orders for one wallet and epoch. */
  readonly orders: readonly Order[]
}

/** Encoded call and its gas limit. */
export type BuildBuyCoverReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildBuyCoverErrorType = Error

// ==================== Action ====================

/**
 * Build a policy wallet cover purchase.
 * @example buildBuyCover(client, parameters)
 */
export function buildBuyCover(
  client: VaneClient,
  parameters: BuildBuyCoverParameters,
): BuildBuyCoverReturnType {
  const { wallet, orders } = parameters

  assertCount(orders.length, 1, maxOrders, 'Orders')
  if (wallet.toLowerCase() === client.deployment.market.toLowerCase())
    throw new TypeError('Buy cover through a policy wallet')
  return buildCall(
    client,
    'buyCover',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'buyCover',
      args: [orders],
    }),
    300_000n * BigInt(orders.length),
  )
}
