import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError, type VaneErrorType } from '../../errors/VaneError.js'
import { type ExplainReturnType, explain } from '../../explain.js'
import { type Order } from '../../types.js'

// ==================== Types ====================

/** Order to price. */
export type ReadQuoteParameters = {
  /** Exact coverage size and terms to quote. */
  readonly order: Order
}

/** Fresh quote or an expected on-chain refusal. */
export type ReadQuoteReturnType =
  | {
      /** Whether a quote is available. */
      readonly ok: true
      /** Quoted total premium in USDC base units. */
      readonly premiumUsdc: bigint
      /** Maximum payout in USDC base units. */
      readonly maximumPayoutUsdc: bigint
    }
  | {
      /** Whether a quote is available. */
      readonly ok: false
      /** Decoded reason why the order cannot be quoted. */
      readonly reason: ExplainReturnType
    }

/** Unexpected failure such as an unavailable RPC. */
export type ReadQuoteErrorType = VaneErrorType

// ==================== Constants ====================

const unavailableQuoteCodes = new Set([
  'VaneMarket__UnknownVault',
  'VaneVault__InvalidOffer',
  'VaneVault__InvalidPhase',
  'VaneVault__UnregisteredFeed',
  'VaneVault__PremiumRateTooLow',
  'VaneVault__StaleOffer',
  'VaneVault__SalesPaused',
  'VaneVault__InsufficientCapacity',
])

// ==================== Action ====================

/**
 * Quote an order at the latest state for its full requested size.
 * @example await readQuote(client, { order })
 */
export async function readQuote(
  client: VaneClient,
  parameters: ReadQuoteParameters,
): Promise<ReadQuoteReturnType> {
  const { order } = parameters
  try {
    const [premiumUsdc, maximumPayoutUsdc] =
      await client.publicClient.readContract({
        abi: abis.market,
        address: client.deployment.market,
        functionName: 'quote',
        args: [order],
      })
    return { ok: true, premiumUsdc, maximumPayoutUsdc }
  } catch (error) {
    const reason = explain(error)
    if (unavailableQuoteCodes.has(reason.code)) return { ok: false, reason }
    throw new VaneError(reason.sentence, {
      code: reason.code,
      data: reason.data,
      cause: error,
    })
  }
}
