import { z } from 'zod'

import { VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { executeVaultAction } from '../executeVaultAction.js'
import { registerSellerPlaybook } from '../playbooks/registerSellerPlaybook.js'
import { requirePublishedGrid } from '../playbooks/sellerPricing.js'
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
    access: 'write',
    reconcileDecision: ({ epoch, summary }) => ({
      kind: 'reprice',
      epoch,
      summary,
    }),
    run: ({ epoch, summary, offers }) =>
      write(async () => {
        const confirmed = []
        for (const offer of offers) {
          try {
            confirmed.push(
              await executeVaultAction(
                runtime,
                { kind: 'reprice', epoch, summary },
                async ({ vault }) => {
                  if (runtime.playbook)
                    await requirePublishedGrid(runtime, epoch, vault, offer)
                  return sdk.build.postPrice({ ...offer, epoch, vault })
                },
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
    access: 'write',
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
    access: 'write',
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
    access: 'write',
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
    access: 'write',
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
