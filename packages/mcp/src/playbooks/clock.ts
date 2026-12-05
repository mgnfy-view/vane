import { abis, type Vane, VaneError } from '@vane/sdk'

/** Buyer submissions end this many seconds before cover begins. */
export const buyerCutoffLeadSec = 120n

/** Read the exclusive sale and buyer execution windows on the chain clock. */
export async function readPlaybookClock(sdk: Vane): Promise<{
  sale: Awaited<ReturnType<Vane['read']['epoch']>>
  nowSec: bigint
  cutoffSec: bigint
  saleOpen: boolean
  buyerOpen: boolean
}> {
  const { publicClient, deployment } = sdk.client
  const block = await publicClient.getBlock({ blockTag: 'latest' })
  const sale = await publicClient.readContract({
    abi: abis.lens,
    address: deployment.lens,
    functionName: 'getEpoch',
    ...(sdk.client.pinReads && block.number !== null
      ? { blockNumber: block.number }
      : { blockTag: 'latest' }),
  })
  const nowSec = block.timestamp
  const cutoffSec =
    sale.coverStart > buyerCutoffLeadSec
      ? sale.coverStart - buyerCutoffLeadSec
      : 0n
  const saleOpen = nowSec >= sale.saleStart && nowSec < sale.coverStart
  return {
    sale,
    nowSec,
    cutoffSec,
    saleOpen,
    buyerOpen: saleOpen && nowSec < cutoffSec,
  }
}

/** Refuse any new buyer execution outside its epoch or at the exclusive deadline. */
export async function requireBuyerWindow(
  sdk: Vane,
  epoch: bigint,
  expirySec?: bigint,
): Promise<Awaited<ReturnType<typeof readPlaybookClock>>> {
  const clock = await readPlaybookClock(sdk)
  if (!clock.buyerOpen || clock.sale.epoch !== epoch)
    throw new VaneError(
      'Buyer execution closes 120 seconds before cover starts.',
      { code: 'buyerWindowClosed' },
    )
  if (expirySec !== undefined && expirySec <= clock.nowSec)
    throw new VaneError('The quote has expired. Analyze and quote again.', {
      code: 'staleQuote',
    })
  return clock
}

/** Recheck the latest block immediately before issuing a signed transaction. */
export async function requireBuyerDeadline(
  sdk: Vane,
  cutoffSec: bigint,
  expirySec: bigint,
): Promise<void> {
  const { timestamp } = await sdk.client.publicClient.getBlock({
    blockTag: 'latest',
  })
  if (timestamp >= cutoffSec)
    throw new VaneError(
      'Buyer execution closes 120 seconds before cover starts.',
      { code: 'buyerWindowClosed' },
    )
  if (timestamp >= expirySec)
    throw new VaneError('The quote has expired. Analyze and quote again.', {
      code: 'staleQuote',
    })
}
