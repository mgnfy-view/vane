import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { registerTool } from '../registerTool.js'
import { order, uint128 } from '../schemas.js'

const basis = 10_000n
const bps = uint128.refine((amount) => amount <= basis)
const scenarios = z
  .array(
    z.strictObject({
      priceUsdc: uint128.describe(
        'Scenario average price in USDC base units per million output tokens',
      ),
      probabilityBps: bps,
    }),
  )
  .min(1)
  .max(16)
  .refine(
    (entries) =>
      entries.reduce(
        (total, scenario) => total + scenario.probabilityBps,
        0n,
      ) === basis,
    'Scenario probabilities must sum to 10000 basis points.',
  )

/** Register optional, deterministic scenario calculations driven by agent-supplied assumptions. */
export function registerScenarioTools(
  server: McpServer,
  runtime: Runtime,
): void {
  if (runtime.role !== 'underwriter') registerBuyerAnalysis(server, runtime)
  if (runtime.role === 'underwriter')
    registerTool(server, runtime, {
      name: 'price_cover',
      description:
        'Calculate expected payout and a reference per-unit premium under your scenarios, minimum rate, and risk load. This tool does not post an offer.',
      schema: z.strictObject({
        strikeUsdc: uint128,
        ceilingUsdc: uint128,
        minPremiumRateBps: bps,
        riskLoadBps: bps,
        scenarios,
      }),
      access: 'read',
      run: ({
        strikeUsdc,
        ceilingUsdc,
        minPremiumRateBps,
        riskLoadBps,
        scenarios,
      }) => {
        if (ceilingUsdc <= strikeUsdc)
          throw new VaneError('Ceiling must exceed strike.', {
            code: 'invalidSpread',
          })
        const maxPayoutUsdc = ceilingUsdc - strikeUsdc
        const weightedPayout = scenarios.reduce(
          (sum, scenario) =>
            sum +
            payout(scenario.priceUsdc, strikeUsdc, ceilingUsdc) *
              scenario.probabilityBps,
          0n,
        )
        const expectedPayoutUsdc = weightedPayout / basis
        const floorPremiumUsdc = ceilDiv(
          maxPayoutUsdc * minPremiumRateBps,
          basis,
        )
        const loadedPremiumUsdc = ceilDiv(
          weightedPayout * (basis + riskLoadBps),
          basis * basis,
        )
        const referencePremiumUsdc = greaterOf(
          loadedPremiumUsdc,
          floorPremiumUsdc,
        )
        return {
          expectedPayoutUsdc,
          maxPayoutUsdc,
          floorPremiumUsdc,
          referencePremiumUsdc,
        }
      },
    })
}

function registerBuyerAnalysis(server: McpServer, runtime: Runtime) {
  const { sdk } = runtime
  registerTool(server, runtime, {
    name: 'analyze_cover',
    description:
      'Evaluate a cover split for one model and epoch. Uses exact quotes and your scenario probabilities. All prices are USDC base units.',
    schema: z.strictObject({ orders: z.array(order).min(1).max(8), scenarios }),
    access: 'read',
    run: async ({ orders, scenarios }) => {
      const first = orders[0]
      if (
        !first ||
        orders.some(
          ({ index, epoch }) => index !== first.index || epoch !== first.epoch,
        )
      )
        throw new VaneError('Analyze orders for the same model and epoch.', {
          code: 'invalidAnalysisOrders',
        })

      let premiumUsdc = 0n
      const totals = scenarios.map(() => 0n)
      const split = []
      for (const order of orders) {
        const quote = await sdk.read.quote({ order })
        if (!quote.ok)
          return {
            status: 'unavailable',
            vault: order.vault,
            reason: quote.reason,
          }
        premiumUsdc += quote.premiumUsdc
        split.push({ vault: order.vault, units: order.units, ...quote })
        for (const [i, scenario] of scenarios.entries()) {
          totals[i] =
            (totals[i] ?? 0n) +
            order.units *
              payout(scenario.priceUsdc, order.strike, order.ceiling)
        }
      }

      const units = orders.reduce((sum, order) => sum + order.units, 0n)
      const estimates = scenarios.map((scenario, i) => {
        const payoutUsdc = totals[i] ?? 0n
        return {
          ...scenario,
          payoutUsdc,
          netComputeCostUsdc:
            scenario.priceUsdc * units + premiumUsdc - payoutUsdc,
        }
      })
      const expectedPayoutUsdc =
        estimates.reduce(
          (sum, scenario) =>
            sum + scenario.probabilityBps * scenario.payoutUsdc,
          0n,
        ) / basis
      const worstScenarioCostUsdc = estimates.reduce(
        (max, scenario) => greaterOf(scenario.netComputeCostUsdc, max),
        0n,
      )
      return {
        status: 'quoted',
        premiumUsdc,
        expectedPayoutUsdc,
        expectedNetValueUsdc: expectedPayoutUsdc - premiumUsdc,
        worstScenarioCostUsdc,
        split,
        estimates,
      }
    },
  })
}

function payout(priceUsdc: bigint, strikeUsdc: bigint, ceilingUsdc: bigint) {
  if (priceUsdc <= strikeUsdc) return 0n
  return (priceUsdc > ceilingUsdc ? ceilingUsdc : priceUsdc) - strikeUsdc
}

function ceilDiv(value: bigint, divisor: bigint) {
  return (value + divisor - 1n) / divisor
}

function greaterOf(a: bigint, b: bigint) {
  if (a > b) return a
  return b
}
