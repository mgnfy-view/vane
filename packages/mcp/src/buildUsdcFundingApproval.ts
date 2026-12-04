import { type Address } from 'viem'

import { buildApproval } from './buildApproval.js'
import { type Runtime } from './createRuntime.js'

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
