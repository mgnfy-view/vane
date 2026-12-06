import { type Address, isAddressEqual } from 'viem'

import { abis, type Order, units } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import {
  authorizeDelegate,
  readManagedVault,
  readManagedWallet,
  requireOwner,
} from './managedContracts.js'
import { buildApproval } from './ownerApprovals.js'

/** Propose only the native gas shortfall reported by the shared transaction journal. */
export async function buildGasApproval(
  runtime: Runtime,
  details: unknown,
  deadlineSec?: bigint,
): Promise<Awaited<ReturnType<typeof buildApproval>> | undefined> {
  const { sdk, signer, owner, approval } = runtime
  if (!signer || !owner || !approval || !details || typeof details !== 'object')
    return undefined
  if (
    !('gasShortfallWei' in details) ||
    typeof details.gasShortfallWei !== 'bigint' ||
    details.gasShortfallWei <= 0n
  )
    return undefined

  const step = sdk.client.network === 'testnet' ? units.weibarsPerTinybar : 1n
  const valueWeibar = ((details.gasShortfallWei + step - 1n) / step) * step
  return buildDelegateGasApproval(runtime, valueWeibar, deadlineSec).catch(
    () => undefined,
  )
}

/** Propose one owner-signed native transfer to the authorized connection delegate. */
export async function buildDelegateGasApproval(
  runtime: Runtime,
  valueWeibar: bigint,
  deadlineSec?: bigint,
) {
  const { delegate, expiry } = await authorizeDelegate(runtime)
  const call = await runtime.sdk.build.transferHbar({
    sender: requireOwner(runtime.owner),
    recipient: delegate,
    valueWeibar,
  })
  return buildApproval(
    runtime,
    'Fund delegate gas',
    [call],
    deadlineSec !== undefined && deadlineSec < expiry ? deadlineSec : expiry,
  )
}

/** Ask the owner to transfer USDC to their managed contract. */
export function buildUsdcFundingApproval(
  runtime: Runtime,
  recipient: Address,
  amountUsdc: bigint,
  deadlineSec?: bigint,
): ReturnType<typeof buildApproval> {
  const label =
    runtime.role === 'buyer' ? 'Fund policy wallet' : 'Fund underwriting vault'
  const transfer = runtime.sdk.build.transferUsdc({ recipient, amountUsdc })
  return buildApproval(runtime, label, [transfer], deadlineSec)
}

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
    readManagedWallet(runtime),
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

/** Propose collateral only for the underwriter's own vault when a deposit would make the quote fillable. */
export async function buildVaultFundingApproval(
  runtime: Runtime,
  order: Order,
): Promise<Awaited<ReturnType<typeof buildUsdcFundingApproval>> | undefined> {
  if (runtime.role !== 'underwriter' || !runtime.owner || !runtime.approval)
    return undefined

  const vault = await readManagedVault(runtime)
  if (!isAddressEqual(vault.vault, order.vault)) return undefined

  const feed = vault.feeds.find((entry) =>
    isAddressEqual(entry.feed, order.index),
  )
  const payout = (order.ceiling - order.strike) * order.units
  if (
    !feed ||
    payout <= 0n ||
    payout > feed.limits.maxExposure - feed.locked ||
    payout <= vault.availableCapital
  )
    return undefined

  const reservedPayouts = await runtime.sdk.client.publicClient.readContract({
    abi: abis.vault,
    address: vault.vault,
    functionName: 'totalClaimable',
  })
  // availableCapital is floored at zero, so include the full reserve to calculate the deposit.
  const missingUsdc =
    vault.totalLocked + reservedPayouts + payout - vault.balance
  if (missingUsdc <= 0n) return undefined
  const sale = await runtime.sdk.read.epoch()
  if (sale.phase !== 1 || sale.epoch !== order.epoch) return undefined

  return buildUsdcFundingApproval(
    runtime,
    vault.vault,
    missingUsdc,
    sale.coverStart,
  )
}
