import { isAddressEqual } from 'viem'

import { estimateCallGas, type Order, VaneError } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import { buildBuyerFundingApproval } from './fundingApprovals.js'
import { readManagedWallet } from './managedContracts.js'
import { buildApproval } from './ownerApprovals.js'
import { executeAuditedTrade } from './tradeAudit.js'
import { recordAudit } from './recordAudit.js'

/** Execute a delegated purchase or return an owner approval if the agent allowance is exceeded. */
export async function purchaseCover(
  runtime: Runtime,
  { orders, summary }: { orders: readonly Order[]; summary: string },
): Promise<unknown> {
  const { sdk, signer } = runtime
  const firstOrder = orders[0]
  if (!firstOrder || orders.some((order) => order.epoch !== firstOrder.epoch))
    throw new VaneError('Submit at least one order, all for the same epoch.', {
      code: 'invalidOrderEpochs',
    })

  const { epoch } = firstOrder
  const wallet = await readManagedWallet(runtime)
  if (!signer || !isAddressEqual(wallet.agent, signer))
    throw new VaneError(
      'The configured account is not this wallet’s buyer agent.',
      { code: 'wrongAgent' },
    )

  try {
    const { receipt, audit } = await executeAuditedTrade(
      runtime,
      {
        kind: 'buy',
        data: {
          units: orders
            .reduce((total, order) => total + order.units, 0n)
            .toString(),
          ...(orders.every((order) =>
            isAddressEqual(order.index, firstOrder.index),
          ) && {
            modelId: (await sdk.read.feeds().catch(() => [])).find(({ feed }) =>
              isAddressEqual(feed, firstOrder.index),
            )?.modelId,
          }),
        },
        epoch,
        summary,
      },
      () => sdk.write.buyCover({ wallet: wallet.wallet, orders }),
    )
    const tx = receipt.transactionHash
    return {
      status: 'confirmed',
      tx,
      ...(sdk.links ? { link: sdk.links.tx(tx) } : {}),
      events: receipt.events,
      audit,
    }
  } catch (error) {
    const reason = sdk.explain(error, { epoch, address: wallet.wallet, wallet })
    const funding = await buildBuyerFundingApproval(runtime, {
      orders,
      epoch,
      failure: reason,
      byOwner: false,
    }).catch(() => undefined)
    if (funding) {
      const audit = await recordAudit(runtime, {
        kind: 'proposal',
        epoch,
        summary,
      })
      return { ...funding, audit }
    }
    if (
      reason.code !== 'VaneWallet__AgentAllowanceExceeded' ||
      !runtime.approval ||
      !runtime.owner
    ) {
      throw new VaneError(reason.sentence, {
        code: reason.code,
        data: reason.data,
        cause: error,
      })
    }

    const call = sdk.build.buyCover({ wallet: wallet.wallet, orders })
    // The owner still has the epoch budget, per-model cap, and order slippage limits.
    try {
      const { gas } = await estimateCallGas(sdk.client, {
        sender: runtime.owner,
        call,
      })
      await sdk.client.publicClient.call({
        ...call,
        gas,
        account: runtime.owner,
      })
    } catch (ownerError) {
      const funding = await buildBuyerFundingApproval(runtime, {
        orders,
        epoch,
        failure: sdk.explain(ownerError),
        byOwner: true,
      }).catch(() => undefined)
      if (!funding) throw ownerError
      const audit = await recordAudit(runtime, {
        kind: 'proposal',
        epoch,
        summary,
      })
      return { ...funding, audit }
    }
    const sale = await sdk.read.epoch()
    const request = await buildApproval(
      runtime,
      'Approve cover purchase',
      [call],
      sale.coverStart,
    )
    const audit = await recordAudit(runtime, {
      kind: 'proposal',
      epoch,
      summary,
    })
    return { ...request, reason, audit }
  }
}
