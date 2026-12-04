import { type Order } from '@vane/sdk'

import { buildUsdcFundingApproval } from './buildUsdcFundingApproval.js'
import { type Runtime } from './createRuntime.js'
import { readManagedContract } from './readManagedContract.js'

/** Requote a failed premium transfer and propose a deposit for the policy wallet's USDC shortfall. */
export async function buildBuyerFundingApproval(
  runtime: Runtime,
  parameters: {
    readonly orders: readonly Order[]
    readonly epoch: bigint
    readonly failure: ReturnType<Runtime['sdk']['explain']>
    readonly byOwner: boolean
  },
): Promise<
  | (Awaited<ReturnType<typeof buildUsdcFundingApproval>> & {
      readonly reason: {
        readonly code: string
        readonly sentence: string
        readonly data: unknown
      }
    })
  | undefined
> {
  const { orders, epoch, failure, byOwner } = parameters
  const { sdk } = runtime
  const transferFailedForBalance =
    failure.code === 'SafeERC20FailedOperation' ||
    failure.code === 'ERC20InsufficientBalance' ||
    (sdk.client.network === 'local' &&
      failure.code === 'Error' &&
      failure.sentence === '_transfer: insufficient balance')
  if (!runtime.owner || !runtime.approval || !transferFailedForBalance)
    return undefined

  const [sale, wallet] = await Promise.all([
    sdk.read.epoch(),
    readManagedContract(runtime, 'wallet'),
  ])
  if (sale.phase !== 1 || sale.epoch !== epoch || wallet.epoch !== epoch)
    return undefined

  let premiumUsdc = 0n
  for (const order of orders) {
    const quote = await sdk.read.quote({ order })
    if (!quote.ok || quote.premiumUsdc > order.maxPremium) return undefined
    if (
      !byOwner &&
      quote.premiumUsdc * 10_000n >
        quote.maximumPayoutUsdc * wallet.limits.maxPremiumRateBps
    )
      return undefined
    premiumUsdc += quote.premiumUsdc
  }
  if (wallet.premium + premiumUsdc > wallet.limits.epochPremiumBudget)
    return undefined
  if (
    !byOwner &&
    wallet.agentPremium + premiumUsdc > wallet.limits.agentAllowance
  )
    return undefined

  const missingUsdc = premiumUsdc - wallet.balance
  if (missingUsdc <= 0n) return undefined
  const approval = await buildUsdcFundingApproval(
    runtime,
    wallet.wallet,
    missingUsdc,
    sale.coverStart,
  )
  return {
    ...approval,
    reason: {
      code: 'buyerUsdcUnfunded',
      sentence:
        'Fund the policy wallet, then retry the purchase with the same request ID.',
      data: { missingUsdc, premiumUsdc, balanceUsdc: wallet.balance },
    },
  }
}
