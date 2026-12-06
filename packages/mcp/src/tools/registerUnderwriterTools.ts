import { z } from 'zod'

import { type Decision, sellerDecisionData, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { executeVaultAction } from '../executeVaultAction.js'
import { registerSellerPlaybook } from '../playbooks/registerSellerPlaybook.js'
import {
  offerViewKey,
  requirePublishedGrid,
} from '../playbooks/sellerPricing.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import { address, summary, timestamp, uint, uint128 } from '../schemas.js'

// ==================== Constants ====================

const offer = {
  epoch: uint,
  feed: address,
  strikeUsdc: uint128,
  ceilingUsdc: uint128,
  summary,
}

// ==================== Action ====================

/** Publish, pause, and settle offers through the configured pricer. */
export function registerUnderwriterTools(
  server: ToolServer,
  runtime: Runtime,
): void {
  const { sdk, write } = runtime
  if (runtime.playbook) registerSellerPlaybook(server, runtime)
  registerTool(server, runtime, {
    name: 'post_prices',
    description: runtime.sharedWrite
      ? 'Publish or replace one offer for the current sale epoch.'
      : 'Publish or replace up to eight offers for the current sale epoch. Each offer is a separate transaction. The batch stops at the first failure.',
    schema: z.strictObject({
      epoch: uint,
      summary,
      pricingId: z.uuid().optional(),
      offers: z
        .array(
          z.strictObject({
            feed: address,
            strikeUsdc: uint128,
            ceilingUsdc: uint128,
            premiumUsdc: uint128,
            expirySec: timestamp,
          }),
        )
        .min(1)
        .max(runtime.sharedWrite ? 1 : 8),
    }),
    effect: 'write',
    journalRequest: true,
    reconcileDecision: async (
      { epoch, summary, offers, pricingId },
      success,
    ) => {
      const offer = offers[0]
      const data =
        success && offer && pricingId
          ? await readPriceView(runtime, pricingId, epoch, offer)
          : undefined
      if (data && offer)
        await runtime.playbook?.setPublishedView(
          offerViewKey(epoch, offer),
          data,
        )
      return { kind: 'reprice', epoch, summary, ...(data ? { data } : {}) }
    },
    run: ({ epoch, summary, offers, pricingId }, requestId) =>
      write(async () => {
        const confirmed = []
        if (runtime.playbook && !pricingId)
          throw new VaneError(
            'Price the feed first and pass the returned pricing ID.',
            { code: 'pricingRequired' },
          )
        const feeds = pricingId ? [] : await sdk.read.feeds().catch(() => [])
        for (const offer of offers) {
          try {
            const data = pricingId
              ? await readPriceView(runtime, pricingId, epoch, offer)
              : undefined
            const decision: Pick<
              Decision,
              'kind' | 'epoch' | 'summary' | 'data'
            > & { requestId?: string } = {
              kind: 'reprice',
              ...(requestId && { requestId }),
              epoch,
              summary,
              data: data ?? {
                modelId: feeds.find((row) => row.feed === offer.feed)?.modelId,
              },
            }
            confirmed.push(
              await executeVaultAction(
                runtime,
                decision,
                async ({ vault }) => {
                  if (runtime.playbook)
                    await requirePublishedGrid(runtime, epoch, vault, offer)
                  return sdk.build.postPrice({ ...offer, epoch, vault })
                },
                data
                  ? async () =>
                      runtime.playbook?.setPublishedView(
                        offerViewKey(epoch, offer),
                        data,
                      )
                  : undefined,
              ),
            )
          } catch (error) {
            if (confirmed.length === 0) throw error
            return {
              status: 'partial',
              confirmed,
              failedOffer: confirmed.length + 1,
              error: sdk.explain(error),
            }
          }
        }
        return { status: 'confirmed', confirmed }
      }),
  })
  registerTool(server, runtime, {
    name: 'pause_offer',
    description: 'Pause one offer of the configured vault.',
    schema: z.strictObject(offer),
    effect: 'write',
    journalRequest: true,
    reconcileDecision: ({ epoch, summary }) => ({
      kind: 'pause',
      epoch,
      summary,
    }),
    run: ({ summary, ...terms }) =>
      write(() =>
        executeVaultAction(
          runtime,
          { kind: 'pause', epoch: terms.epoch, summary },
          ({ vault }) => sdk.build.pauseOffer({ ...terms, vault }),
        ),
      ),
  })
  registerTool(server, runtime, {
    name: 'pause_sales',
    description: 'Immediately pause all new sales for the configured vault.',
    schema: z.strictObject({ summary }),
    effect: 'write',
    journalRequest: true,
    run: ({ summary }) =>
      write(async () => {
        const { epoch } = await sdk.read.epoch()
        return executeVaultAction(
          runtime,
          { kind: 'pause', epoch, summary },
          ({ vault }) => sdk.build.setSalesPaused({ vault, isPaused: true }),
        )
      }),
  })
  registerSettlementTools(server, runtime)
}

// ==================== Internal helpers ====================

async function readPriceView(
  runtime: Runtime,
  pricingId: string,
  epoch: bigint,
  offer: Parameters<typeof offerViewKey>[1],
) {
  const pricing = await runtime.playbook?.getPricing(pricingId)
  const terms = pricing?.data.q.find(
    ([strike, ceiling, premium]) =>
      strike === offer.strikeUsdc.toString() &&
      ceiling === offer.ceilingUsdc.toString() &&
      premium === offer.premiumUsdc.toString(),
  )
  if (
    !pricing ||
    pricing.epoch !== epoch ||
    pricing.feed !== offer.feed ||
    !terms
  )
    throw new VaneError(
      'The offer does not match this epoch’s computed pricing.',
      { code: 'pricingMismatch' },
    )
  return sellerDecisionData.parse({ ...pricing.data, q: [terms] })
}

function registerSettlementTools(server: ToolServer, runtime: Runtime) {
  const { sdk, write } = runtime
  registerTool(server, runtime, {
    name: 'settle_batch',
    description:
      'Settle a bounded batch of positions from the configured vault for a completed epoch.',
    schema: z.strictObject({
      epoch: uint,
      limit: uint.refine((value) => value >= 1n && value <= 16n),
      summary,
    }),
    effect: 'write',
    journalRequest: true,
    reconcileDecision: ({ epoch, summary }) => ({
      kind: 'settle',
      epoch,
      summary,
    }),
    run: ({ summary, ...batch }) =>
      write(() =>
        executeVaultAction(
          runtime,
          { kind: 'settle', epoch: batch.epoch, summary },
          ({ vault }) => sdk.build.settleBatch({ ...batch, vault }),
        ),
      ),
  })
  registerTool(server, runtime, {
    name: 'settle_position',
    description:
      'Settle one position from the configured vault after its cover period.',
    schema: z.strictObject({ id: uint, summary }),
    effect: 'write',
    journalRequest: true,
    reconcileDecision: async ({ id, summary }) => ({
      kind: 'settle',
      epoch: (await sdk.read.position({ id })).epoch,
      summary,
    }),
    run: ({ id, summary }) =>
      write(async () => {
        const position = await sdk.read.position({ id })
        return executeVaultAction(
          runtime,
          { kind: 'settle', epoch: position.epoch, summary },
          ({ vault }) => {
            if (position.vault !== vault)
              throw new VaneError(
                'This position belongs to a different underwriting vault.',
                { code: 'wrongVault' },
              )
            return sdk.build.settlePosition({ id })
          },
        )
      }),
  })
}
