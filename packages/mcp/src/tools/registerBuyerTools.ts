import { z } from 'zod'

import { type Runtime } from '../createRuntime.js'
import { executeBuyerPositionAction } from '../executeBuyerPositionAction.js'
import { registerBuyerPlaybook } from '../playbooks/registerBuyerPlaybook.js'
import { purchaseCover } from '../purchaseCover.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import { order, summary, uint } from '../schemas.js'

/** Register buyer transactions that can only use the configured delegated agent. */
export function registerBuyerTools(server: ToolServer, runtime: Runtime): void {
  if (runtime.playbook) registerBuyerPlaybook(server, runtime)
  else
    registerTool(server, runtime, {
      name: 'buy_cover',
      description:
        'Buy up to 16 exact offers via the configured policy wallet. Use current quotes and maximum premiums. A premium shortfall can return a funding approval. An exceeded agent allowance can return a purchase approval.',
      schema: z.strictObject({
        orders: z.array(order).min(1).max(16),
        summary,
      }),
      effect: 'write',
      journalRequest: true,
      run: (input) => runtime.write(() => purchaseCover(runtime, input)),
    })
  registerTool(server, runtime, {
    name: 'settle_cover',
    description:
      'Settle a position belonging to the configured buyer wallet after its cover period.',
    schema: z.strictObject({ id: uint, summary }),
    effect: 'write',
    journalRequest: true,
    reconcileDecision: async ({ id, summary }) => ({
      kind: 'settle',
      epoch: (await runtime.sdk.read.position({ id })).epoch,
      summary,
    }),
    run: (params) =>
      runtime.write(() =>
        executeBuyerPositionAction(runtime, { ...params, kind: 'settle' }),
      ),
  })
  registerTool(server, runtime, {
    name: 'retry_payout',
    description:
      'Retry deferred USDC delivery from this position’s vault to the configured buyer wallet.',
    schema: z.strictObject({ id: uint, summary }),
    effect: 'destructive',
    journalRequest: true,
    reconcileDecision: async ({ id, summary }) => ({
      kind: 'settle',
      epoch: (await runtime.sdk.read.position({ id })).epoch,
      summary,
    }),
    run: (params) =>
      runtime.write(() =>
        executeBuyerPositionAction(runtime, { ...params, kind: 'retryPayout' }),
      ),
  })
}
