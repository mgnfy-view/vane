import { randomUUID } from 'node:crypto'

import { type Address } from 'viem'

import { type Order, type Vane, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { readManagedWallet } from '../managedContracts.js'
import { requireBuyerWindow } from './clock.js'
import { buyerTrailData } from './decisionData.js'
import { basis, type Forecast, max, min, payout } from './scenarios.js'

type Wallet = Awaited<ReturnType<Vane['read']['wallet']>>
type Board = Awaited<ReturnType<Vane['read']['board']>>
type Offer = Board['groups'][number]['offers'][number]
type Leg = { vault: Address; offer: Offer; units: bigint }
type Candidate = ReturnType<typeof evaluate>
type TradeKind = 'single' | 'split' | 'smaller'

/** Evaluate one new purchase of each size and diversification strategy, plus skip. */
export async function analyzeCover(
  runtime: Runtime,
  parameters: {
    feed: Address
    epoch: bigint
    expectedUsageUnits: bigint
    scenarios: Forecast
  },
): Promise<unknown> {
  const { sdk, playbook } = runtime
  const { feed, epoch, expectedUsageUnits, scenarios } = parameters
  if (!playbook) throw new Error('Shared playbook storage is unavailable.')
  const clock = await requireBuyerWindow(sdk, epoch)
  const [wallet, board, feeds] = await Promise.all([
    readManagedWallet(runtime),
    sdk.read.board({ epoch }),
    sdk.read.feeds(),
  ])
  const model = wallet.feeds.find((row) => row.feed === feed)
  if (!model || wallet.epoch !== epoch)
    throw new VaneError('Select a registered feed in the current sale.', {
      code: 'unknownFeed',
    })

  const modelId = feeds.find((row) => row.feed === feed)?.modelId
  const uncoveredUnits = remaining(expectedUsageUnits, model.usedThisEpoch)
  const offers = board.groups.flatMap(({ vault, offers }) =>
    offers
      .filter((offer) => offer.live && offer.feed === feed)
      .map((offer) => ({
        vault,
        offer,
        units: min(
          uncoveredUnits,
          offer.availableExposure / (offer.ceiling - offer.strike),
        ),
      })),
  )
  const estimate = (legs: Leg[]) =>
    evaluate(legs, { epoch, wallet, model, scenarios, expectedUsageUnits })
  const best = selectCandidates(offers, uncoveredUnits, estimate, wallet, model)
  const candidates = [...best].map(([kind, { legs, ...metrics }]) => ({
    kind,
    candidateId: randomUUID(),
    ...metrics,
    expirySec: legs.reduce(
      (end, { offer }) => min(end, offer.validUntil),
      min(clock.cutoffSec, clock.nowSec + 300n),
    ),
  }))
  const { legs: _legs, ...skipMetrics } = estimate([])
  const skip = {
    kind: 'skip' as const,
    candidateId: randomUUID(),
    ...skipMetrics,
  }
  const results = [...candidates, skip]
  const analysisId = randomUUID()
  const { epochPremiumBudget, agentAllowance, maxPremiumRateBps } =
    wallet.limits
  await playbook.putAnalysis({
    id: analysisId,
    payload: {
      epoch,
      feed,
      expectedUsageUnits,
      scenarios,
      candidates: results.map(
        ({
          kind,
          candidateId,
          premiumUsdc,
          expectedPayoutUsdc,
          expectedNetValueUsdc,
          worstScenarioBillUsdc,
          limitFit,
        }) => ({
          kind,
          candidateId,
          premiumUsdc,
          expectedPayoutUsdc,
          expectedNetValueUsdc,
          worstScenarioBillUsdc,
          limitFit,
        }),
      ),
    },
    candidates: candidates.map((candidate) => ({
      id: candidate.candidateId,
      selection: {
        analysisId,
        orders: candidate.orders,
        expirySec: candidate.expirySec,
        expectedUsageUnits,
        wallet: wallet.wallet,
        premiumLimits: {
          epochPremiumBudget,
          agentAllowance,
          maxPremiumRateBps,
        },
        auditData: {
          modelId,
          ...buyerTrailData(scenarios, candidate, results, skip),
        },
      },
    })),
    skip: {
      id: skip.candidateId,
      epoch,
      auditData: { modelId, ...buyerTrailData(scenarios, skip, results, skip) },
    },
    expirySec: clock.cutoffSec,
  })
  return {
    epoch,
    feed,
    expectedUsageUnits,
    alreadyCoveredUnits: model.usedThisEpoch,
    uncoveredUnits,
    failedVaults: board.failedVaults,
    analysisId,
    candidates: results,
  }
}

/** Compute the exact onchain policy constraints for one set of freshly quoted legs. */
export function purchaseLimitFit(
  wallet: Wallet,
  model: Wallet['feeds'][number],
  orders: readonly Order[],
  expectedUsageUnits: bigint,
): {
  balance: boolean
  epochBudget: boolean
  agentAllowance: boolean
  premiumRate: boolean
  feedCap: boolean
  expectedUsage: boolean
} {
  const premium = orders.reduce((total, order) => total + order.maxPremium, 0n)
  const units = orders.reduce((total, order) => total + order.units, 0n)
  return {
    balance: premium <= wallet.balance,
    epochBudget: premium + wallet.premium <= wallet.limits.epochPremiumBudget,
    agentAllowance:
      premium + wallet.agentPremium <= wallet.limits.agentAllowance,
    premiumRate: orders.every(
      (order) =>
        order.maxPremium * basis <=
        (order.ceiling - order.strike) *
          order.units *
          wallet.limits.maxPremiumRateBps,
    ),
    feedCap: units + model.usedThisEpoch <= model.cap,
    expectedUsage: units + model.usedThisEpoch <= expectedUsageUnits,
  }
}

function selectCandidates(
  offers: Leg[],
  uncovered: bigint,
  estimate: (legs: Leg[]) => Candidate,
  wallet: Wallet,
  model: Wallet['feeds'][number],
) {
  const best = new Map<TradeKind, Candidate>()
  function compare(kind: TradeKind, legs: Leg[]) {
    if (legs.some(({ units }) => units === 0n)) return
    const current = estimate(legs)
    const previous = best.get(kind)
    if (!previous || isBetter(current, previous)) best.set(kind, current)
  }
  for (const [i, first] of offers.entries()) {
    if (first.units === uncovered) compare('single', [first])
    if (uncovered > 1n) {
      const { epochPremiumBudget, agentAllowance } = wallet.limits
      const availablePremium = min(
        wallet.balance,
        min(
          remaining(epochPremiumBudget, wallet.premium),
          remaining(agentAllowance, wallet.agentPremium),
        ),
      )
      const availableUnits = min(
        first.units,
        remaining(model.cap, model.usedThisEpoch),
      )
      const affordableUnits =
        first.offer.premiumPerUnit > 0n
          ? availablePremium / first.offer.premiumPerUnit
          : availableUnits
      const target = min(availableUnits, uncovered / 2n)
      const size = min(target, affordableUnits) || target
      compare('smaller', [{ ...first, units: size }])
    }
    for (const second of offers.slice(i + 1)) {
      if (first.vault === second.vault || uncovered < 2n) continue
      if (first.units + second.units < uncovered) continue
      const lower = remaining(uncovered, second.units) || 1n
      const upper = min(first.units, uncovered - 1n)
      const left = min(upper, uncovered / 2n < lower ? lower : uncovered / 2n)
      compare('split', [
        { ...first, units: left },
        { ...second, units: uncovered - left },
      ])
    }
  }
  return best
}

function evaluate(
  legs: readonly Leg[],
  {
    epoch,
    wallet,
    model,
    scenarios,
    expectedUsageUnits,
  }: {
    epoch: bigint
    wallet: Wallet
    model: Wallet['feeds'][number]
    scenarios: Forecast
    expectedUsageUnits: bigint
  },
) {
  const orders = legs.map(({ vault, offer, units }) => ({
    vault,
    index: offer.feed,
    epoch,
    strike: offer.strike,
    ceiling: offer.ceiling,
    units,
    maxPremium: offer.premiumPerUnit * units,
  }))
  const premiumUsdc = orders.reduce((sum, order) => sum + order.maxPremium, 0n)
  const estimates = scenarios.map(({ priceUsdc, probabilityBps }) => {
    const payoutUsdc = orders.reduce(
      (sum, { units, strike, ceiling }) =>
        sum + units * payout(priceUsdc, strike, ceiling),
      0n,
    )
    return {
      priceUsdc,
      probabilityBps,
      payoutUsdc,
      billUsdc: priceUsdc * expectedUsageUnits + premiumUsdc - payoutUsdc,
    }
  })
  const expectedPayoutUsdc =
    estimates.reduce(
      (sum, row) => sum + row.payoutUsdc * row.probabilityBps,
      0n,
    ) / basis
  const worstScenarioBillUsdc = estimates.reduce(
    (worst, row) => max(worst, row.billUsdc),
    0n,
  )
  return {
    legs,
    orders,
    premiumUsdc,
    expectedPayoutUsdc,
    expectedNetValueUsdc: expectedPayoutUsdc - premiumUsdc,
    worstScenarioBillUsdc,
    estimates,
    limitFit: purchaseLimitFit(wallet, model, orders, expectedUsageUnits),
  }
}

function isBetter(a: Candidate, b: Candidate) {
  const failures = (candidate: Candidate) =>
    Object.entries(candidate.limitFit).reduce(
      (total, [limit, fits]) =>
        total + (fits ? 0 : limit === 'agentAllowance' ? 1 : 2),
      0,
    )
  const difference = failures(a) - failures(b)
  if (difference !== 0) return difference < 0
  if (a.worstScenarioBillUsdc !== b.worstScenarioBillUsdc)
    return a.worstScenarioBillUsdc < b.worstScenarioBillUsdc
  return a.expectedNetValueUsdc > b.expectedNetValueUsdc
}

function remaining(total: bigint, used: bigint) {
  return total > used ? total - used : 0n
}
