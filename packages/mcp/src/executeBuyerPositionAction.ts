import { isAddressEqual } from 'viem'

import { VaneError } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import { readManagedWallet } from './managedContracts.js'
import { recordAudit } from './recordAudit.js'

/** Settle the buyer's position or retry delivery of its reserved payout. */
export async function executeBuyerPositionAction(
  runtime: Runtime,
  parameters: { id: bigint; summary: string; kind: 'settle' | 'retryPayout' },
): Promise<unknown> {
  const { id, summary, kind } = parameters
  const { sdk, signer } = runtime
  const { wallet, agent } = await readManagedWallet(runtime)
  if (!signer || !isAddressEqual(agent, signer))
    throw new VaneError(
      'The configured account is not this wallet’s buyer agent.',
      { code: 'wrongAgent' },
    )

  const position = await sdk.read.position({ id })
  if (!isAddressEqual(position.beneficiary, wallet))
    throw new VaneError('This position belongs to a different policy wallet.', {
      code: 'wrongWallet',
    })
  if (kind === 'retryPayout' && !position.settled)
    throw new VaneError('Settle the position before retrying its payout.', {
      code: 'positionUnsettled',
    })

  const receipt =
    kind === 'settle'
      ? await sdk.write.settlePosition({ id })
      : await sdk.write.claimPayout({
          vault: position.vault,
          beneficiary: wallet,
        })
  const tx = receipt.transactionHash
  const audit = await recordAudit(runtime, {
    kind: 'settle',
    epoch: position.epoch,
    summary,
    tx,
  })
  return {
    status: 'confirmed',
    tx,
    ...(sdk.links ? { link: sdk.links.tx(tx) } : {}),
    ...(runtime.playbook ? {} : { events: receipt.events }),
    audit,
  }
}
