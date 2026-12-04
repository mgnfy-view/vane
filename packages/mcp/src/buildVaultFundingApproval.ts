import { isAddressEqual } from 'viem'

import { abis, type Order } from '@vane/sdk'

import { buildUsdcFundingApproval } from './buildUsdcFundingApproval.js'
import { type Runtime } from './createRuntime.js'
import { readManagedContract } from './readManagedContract.js'

/** Propose collateral only for the underwriter's own vault when a deposit would make the quote fillable. */
export async function buildVaultFundingApproval(
  runtime: Runtime,
  order: Order,
): Promise<Awaited<ReturnType<typeof buildUsdcFundingApproval>> | undefined> {
  if (runtime.role !== 'underwriter' || !runtime.owner || !runtime.approval)
    return undefined

  const vault = await readManagedContract(runtime, 'vault')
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
