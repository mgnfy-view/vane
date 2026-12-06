import { createHash } from 'node:crypto'

import { z } from 'zod'

import { abis, readOfferState, readVaultOffers } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { executeVaultAction } from '../executeVaultAction.js'
import { buildGasApproval } from '../fundingApprovals.js'
import { readManagedVault } from '../managedContracts.js'
import { recordAudit } from '../recordAudit.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import { address, summary, uint } from '../schemas.js'
import { reconcileTrade } from '../tradeAudit.js'
import { readPlaybookClock } from './clock.js'
import { readPlaybookMemory } from './memory.js'
import { min } from './scenarios.js'
import { offerViewKey, priceOffers, priceOffersInput } from './sellerPricing.js'

/** Register pricing and bounded quote refresh for shared underwriting connections. */
export function registerSellerPlaybook(
  server: ToolServer,
  runtime: Runtime,
): void {
  registerTool(server, runtime, {
    name: 'price_offers',
    description:
      'Calculate premiums, save the draft grid and return a pricing ID. Publishing offers requires post_prices.',
    schema: priceOffersInput,
    effect: 'read',
    run: async (input) => {
      const memory = await readPlaybookMemory(runtime)
      const stored = memory.sellerDeskSettings.find(
        ({ settings }) => settings.feed === input.feed,
      )?.settings
      return priceOffers(runtime, { ...stored, ...input })
    },
  })
  registerTool(server, runtime, {
    name: 'get_settlement',
    description:
      'Read the vault’s chain-confirmed count of sold and settled positions for one epoch.',
    schema: z.strictObject({ epoch: uint }),
    effect: 'read',
    run: async ({ epoch }) => {
      const { vault } = await readManagedVault(runtime)
      const { publicClient, deployment } = runtime.sdk.client
      const [sold, settled] = await publicClient.readContract({
        abi: abis.market,
        address: deployment.market,
        functionName: 'epochStatus',
        args: [vault, epoch],
      })
      return { epoch, vault, sold, settled, remaining: sold - settled }
    },
  })
  registerTool(server, runtime, {
    name: 'refresh_quotes',
    description:
      'Renew eligible published offers at the same premiums, pause capacity shortfalls, and report offers that require new pricing.',
    schema: z.strictObject({
      epoch: uint,
      requestId: z.uuid(),
      rationale: summary,
      pausedFeeds: z.array(address).max(32).optional(),
      offset: z.number().int().min(0).max(31).default(0),
      validitySec: z.number().int().min(1).max(2_592_000).optional(),
    }),
    effect: 'write',
    run: (input) => refreshQuotes(runtime, input),
  })
}

async function refreshQuotes(
  runtime: Runtime,
  {
    epoch,
    requestId,
    rationale,
    pausedFeeds,
    offset,
    validitySec,
  }: {
    epoch: bigint
    requestId: string
    rationale: string
    pausedFeeds?: z.output<typeof address>[] | undefined
    offset: number
    validitySec?: number | undefined
  },
) {
  const { sdk, sharedWrite } = runtime
  if (!sharedWrite) throw new Error('Shared journal is unavailable.')
  const { sale, nowSec, saleOpen } = await readPlaybookClock(sdk)
  if (!saleOpen || epoch !== sale.epoch) return { status: 'saleClosed', epoch }
  const vault = await readManagedVault(runtime)
  if (vault.salesPaused) return { status: 'salesPaused', epoch }
  const [published, memory] = await Promise.all([
    readVaultOffers(sdk.client, { epoch, vault: vault.vault }),
    readPlaybookMemory(runtime),
  ])
  const modelPauses = new Set(
    pausedFeeds ??
      memory.sellerDeskSettings
        .filter(({ settings }) => settings.pause)
        .map(({ settings }) => settings.feed),
  )
  const expirySec =
    validitySec === undefined
      ? sale.coverStart
      : min(nowSec + BigInt(validitySec), sale.coverStart)
  const rows = []
  const batchSize = 4
  for (const row of published.slice(offset, offset + batchSize)) {
    const { feed, strike: strikeUsdc, ceiling: ceilingUsdc } = row
    const terms = { feed, strikeUsdc, ceilingUsdc, epoch }
    const risk = vault.feeds.find((model) => model.feed === feed)?.limits
    if (!risk) continue
    const state = await readOfferState(sdk.client, {
      ...terms,
      vault: vault.vault,
      maxIndexMoveBps: risk.maxIndexMoveBps,
    })
    const { offerId, premiumUsdc } = state
    const modelPause = modelPauses.has(feed)
    const capacityPause = row.availableExposure < ceilingUsdc - strikeUsdc
    const belowFloor =
      premiumUsdc * 10_000n <
      (ceilingUsdc - strikeUsdc) * risk.minPremiumRateBps
    const repriceRequired = state.repriceRequired || belowFloor
    if (!state.active) {
      rows.push({ offerId, ...terms, status: 'paused', repriceRequired: false })
      continue
    }
    if (
      !capacityPause &&
      !modelPause &&
      (repriceRequired ||
        expirySec <= state.expirySec ||
        (validitySec !== undefined &&
          row.live &&
          state.expirySec > nowSec + BigInt(validitySec) / 2n))
    ) {
      rows.push({
        offerId,
        ...terms,
        status: repriceRequired ? 'repriceRequired' : 'unchanged',
        repriceRequired,
      })
      continue
    }
    const shouldPause = capacityPause || modelPause
    const kind = shouldPause ? 'pause' : 'reprice'
    const actionId = refreshActionId(requestId, offerId, kind)
    const data = shouldPause
      ? undefined
      : await runtime.playbook?.getPublishedView(
          offerViewKey(epoch, { ...terms, premiumUsdc }),
        )
    try {
      const result = await sharedWrite(
        actionId,
        'refresh_quotes',
        { terms, kind, rationale },
        async () =>
          executeVaultAction(
            runtime,
            {
              kind,
              epoch,
              summary: rationale,
              ...(kind === 'reprice' && { requestId: actionId }),
              ...(data ? { data } : {}),
            },
            ({ vault }) =>
              shouldPause
                ? sdk.build.pauseOffer({ ...terms, vault })
                : sdk.build.postPrice({
                    ...terms,
                    vault,
                    premiumUsdc,
                    expirySec,
                  }),
          ),
        undefined,
        async (tx, success) =>
          !success && kind !== 'reprice'
            ? {}
            : {
                audit:
                  kind === 'reprice'
                    ? await reconcileTrade(runtime, kind, actionId, tx, success)
                    : await recordAudit(runtime, {
                        kind,
                        epoch,
                        summary: rationale,
                        ...(data ? { data } : {}),
                        tx,
                      }),
              },
      )
      rows.push({
        offerId,
        ...terms,
        action: modelPause
          ? 'modelPause'
          : capacityPause
            ? 'capacityPause'
            : 'renewed',
        repriceRequired,
        result,
      })
    } catch (error) {
      const { code, data } = sdk.explain(error)
      if (code === 'delegateUnfunded') {
        const approval = await buildGasApproval(runtime, data, sale.coverStart)
        if (approval)
          return { ...approval, retryRequestId: requestId, offset, rows }
        throw error
      }
      rows.push({
        offerId,
        ...terms,
        status: 'incomplete',
        code,
        repriceRequired,
      })
      return {
        epoch,
        rows,
        status: 'incomplete',
        repriceRequired: rows.some((row) => row.repriceRequired),
        nextOffset: offset,
      }
    }
  }
  return {
    epoch,
    rows,
    status: 'checked',
    repriceRequired: rows.some((row) => row.repriceRequired),
    ...(offset + batchSize < published.length
      ? { nextOffset: offset + batchSize }
      : {}),
  }
}

function refreshActionId(requestId: string, offerId: string, kind: string) {
  const hex = createHash('sha256')
    .update(`${requestId}:${offerId}:${kind}`)
    .digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
