import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { type Runtime } from '../createRuntime.js'
import { executeBuyerPositionAction } from '../executeBuyerPositionAction.js'
import { purchaseCover } from '../purchaseCover.js'
import { registerTool } from '../registerTool.js'
import { order, summary, uint } from '../schemas.js'

/** Register buyer transactions that can only use the configured delegated agent. */
export function registerBuyerTools(server: McpServer, runtime: Runtime): void {
  registerTool(server, runtime, {
    name: 'buy_cover',
    description:
      'Buy up to 16 exact offers via the configured policy wallet. Use current quotes and maximum premiums. An exceeded agent allowance can return an owner approval link.',
    schema: z.strictObject({ orders: z.array(order).min(1).max(16), summary }),
    access: 'write',
    run: (input) => runtime.write(() => purchaseCover(runtime, input)),
  })
  registerTool(server, runtime, {
    name: 'settle_cover',
    description:
      'Settle a position belonging to the configured buyer wallet after its cover period.',
    schema: z.strictObject({ id: uint, summary }),
    access: 'write',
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
    access: 'write',
    run: (params) =>
      runtime.write(() =>
        executeBuyerPositionAction(runtime, { ...params, kind: 'retryPayout' }),
      ),
  })
}
