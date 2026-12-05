import { type z } from 'zod'

import { type buyerDecisionData } from '@vane/sdk'

import { type Forecast } from './scenarios.js'

type BuyerData = z.input<typeof buyerDecisionData>
type Candidate = {
  kind: BuyerData['c']['k']
  orders: readonly { units: bigint }[]
  premiumUsdc: bigint
  expectedNetValueUsdc: bigint
  worstScenarioBillUsdc: bigint
  limitFit: Record<string, boolean>
}

/** Compact forecast shared by buyer and seller decisions. */
export function trailForecast(scenarios: Forecast): BuyerData['f'] {
  return scenarios.map(({ priceUsdc, probabilityBps }) => [
    priceUsdc.toString(),
    Number(probabilityBps),
  ])
}

/** Snapshot the selected candidate and the alternatives evaluated against it. */
export function buyerTrailData(
  scenarios: Forecast,
  chosen: Candidate,
  candidates: readonly Candidate[],
  skip: Candidate,
): BuyerData {
  return {
    f: trailForecast(scenarios),
    c: {
      k: chosen.kind,
      u: chosen.orders
        .reduce((units, order) => units + order.units, 0n)
        .toString(),
      p: chosen.premiumUsdc.toString(),
      e: chosen.expectedNetValueUsdc.toString(),
      w: chosen.worstScenarioBillUsdc.toString(),
      s: skip.worstScenarioBillUsdc.toString(),
    },
    r: candidates
      .filter(({ kind }) => kind !== chosen.kind)
      .map((candidate) => {
        const net = candidate.expectedNetValueUsdc.toString()
        const limit = Object.entries(candidate.limitFit).find(
          ([, fits]) => !fits,
        )?.[0]
        return limit ? [candidate.kind, net, limit] : [candidate.kind, net]
      }),
  }
}
