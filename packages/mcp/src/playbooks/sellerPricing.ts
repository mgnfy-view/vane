import { type Address } from 'viem'
import { z } from 'zod'

import { readFeedPriceAt, readVaultOffers, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { readManagedVault } from '../managedContracts.js'
import { address, uint, uint128 } from '../schemas.js'
import { readPlaybookClock } from './clock.js'
import { trailForecast } from './decisionData.js'
import { basis, ceilDiv, forecast, min, pricePremium } from './scenarios.js'

const oneUsdc = 1_000_000n
const maxOffers = 32
const maxUint128 = (1n << 128n) - 1n

/** Feed-specific pricing assumptions supplied by the owner or model. */
export const deskSettings = z.strictObject({
  feed: address,
  payoutStdDevMultiplierBps: uint128.optional(),
  capitalCostUsdc: uint128.optional(),
  strikeOverridesUsdc: z
    .array(uint128.refine((value) => value > 0n && value <= maxUint128 / 2n))
    .min(1)
    .max(3)
    .optional(),
  pause: z.boolean().optional(),
})

/** Re-price one model on the vault's grid, or identify model pauses. */
export const priceOffersInput = deskSettings.extend({
  epoch: uint,
  scenarios: forecast,
  validitySec: z.number().int().min(1).max(2_592_000).optional(),
  strikeOffsetsBps: z
    .array(uint128.refine((value) => value > 0n && value <= basis))
    .min(1)
    .max(3)
    .optional(),
})

/** Resolve settings and compute seller terms without sending a transaction. */
export async function priceOffers(
  runtime: Runtime,
  input: z.output<typeof priceOffersInput>,
): Promise<unknown> {
  const { sdk, playbook } = runtime
  const {
    epoch,
    feed,
    scenarios,
    payoutStdDevMultiplierBps,
    capitalCostUsdc = 0n,
    strikeOverridesUsdc,
    strikeOffsetsBps,
    pause,
    validitySec,
  } = input
  const { sale, nowSec, saleOpen } = await readPlaybookClock(sdk)
  if (!playbook) throw new Error('Shared playbook storage is unavailable.')
  if (!saleOpen || epoch !== sale.epoch) throw saleClosed()

  const vault = await readManagedVault(runtime)
  const model = vault.feeds.find((row) => row.feed === feed)
  if (!model)
    throw new VaneError('Select a registered feed.', { code: 'unknownFeed' })
  const published = await readVaultOffers(sdk.client, {
    epoch,
    vault: vault.vault,
  })
  const existing = published.filter((row) => row.feed === feed)
  if (pause || !model.limits.maxExposure || vault.salesPaused) {
    return {
      status: 'paused',
      epoch,
      feed,
      offersToPause: existing.map(({ strike, ceiling }) => ({
        feed,
        epoch,
        strikeUsdc: strike,
        ceilingUsdc: ceiling,
      })),
    }
  }
  if (payoutStdDevMultiplierBps === undefined)
    throw new VaneError(
      'Supply the payout standard deviation multiplier in basis points.',
      { code: 'missingMultiplier' },
    )

  const savedGrid = await playbook.readGrid(epoch, feed)
  let saleStartPriceUsdc: bigint | undefined
  let terms = savedGrid?.terms
  if (!savedGrid?.frozen) {
    const publishedGrid = existing.map(({ strike, ceiling }) => ({
      strikeUsdc: strike,
      ceilingUsdc: ceiling,
    }))
    if (existing.length > 0) terms = publishedGrid
    else {
      const strikes =
        strikeOverridesUsdc ??
        (await (async () => {
          saleStartPriceUsdc = await readFeedPriceAt(sdk.client, {
            feed,
            timestampSec: sale.saleStart,
          })
          return defaultStrikes(saleStartPriceUsdc, strikeOffsetsBps)
        })())
      terms = [...new Set(strikes)].map((strikeUsdc) => ({
        strikeUsdc,
        ceilingUsdc: 2n * strikeUsdc,
      }))
    }
    const unused = terms.filter(
      (term) =>
        !existing.some(
          ({ strike, ceiling }) =>
            strike === term.strikeUsdc && ceiling === term.ceilingUsdc,
        ),
    )
    if (published.length + unused.length > maxOffers) throw offerCapReached()
    terms = await playbook.prepareGrid(epoch, feed, terms, existing.length > 0)
  }
  const expirySec =
    validitySec === undefined
      ? sale.coverStart
      : min(sale.coverStart, nowSec + BigInt(validitySec))
  const availableExposure = min(
    vault.availableCapital,
    model.limits.maxExposure - min(model.locked, model.limits.maxExposure),
  )
  const offers = (terms ?? []).map((term) => {
    const price = pricePremium({
      ...term,
      scenarios,
      capitalCostUsdc,
      multiplierBps: payoutStdDevMultiplierBps,
      minPremiumRateBps: model.limits.minPremiumRateBps,
    })
    if (price.premiumUsdc > maxUint128)
      throw new VaneError('The computed premium exceeds the contract limit.', {
        code: 'invalidPremium',
      })
    return {
      feed,
      ...term,
      ...price,
      expirySec,
      canSupportOneUnit:
        availableExposure >= term.ceilingUsdc - term.strikeUsdc,
    }
  })
  const modelId = (await sdk.read.feeds()).find(
    (row) => row.feed === feed,
  )?.modelId
  const pricingId = await playbook.putPricing({
    epoch,
    feed,
    data: {
      modelId,
      f: trailForecast(scenarios),
      l: payoutStdDevMultiplierBps.toString(),
      q: offers.map(({ strikeUsdc, ceilingUsdc, premiumUsdc }) => [
        strikeUsdc.toString(),
        ceilingUsdc.toString(),
        premiumUsdc.toString(),
      ]),
    },
  })
  return {
    status: 'priced',
    pricingId,
    epoch,
    saleStartPriceUsdc,
    payoutStdDevMultiplierBps,
    capitalCostUsdc,
    offers,
  }
}

/** Check the vault-wide cap and lock the computed grid before its first post. */
export async function requirePublishedGrid(
  runtime: Runtime,
  epoch: bigint,
  vault: Address,
  offer: {
    feed: Address
    strikeUsdc: bigint
    ceilingUsdc: bigint
    expirySec: bigint
  },
): Promise<void> {
  const { sdk, playbook } = runtime
  if (!playbook) throw new Error('Shared playbook storage is unavailable.')
  const { sale, saleOpen, nowSec } = await readPlaybookClock(sdk)
  if (
    !saleOpen ||
    epoch !== sale.epoch ||
    offer.expirySec <= nowSec ||
    offer.expirySec > sale.coverStart
  )
    throw saleClosed()

  const published = await readVaultOffers(sdk.client, { epoch, vault })
  const { feed, strikeUsdc, ceilingUsdc } = offer
  if (
    published.some(
      ({ feed: model, strike, ceiling }) =>
        model === feed && strike === strikeUsdc && ceiling === ceilingUsdc,
    )
  )
    return
  if (published.length >= maxOffers) throw offerCapReached()
  if (!(await playbook.freezeGrid(epoch, feed, strikeUsdc, ceilingUsdc)))
    throw new VaneError(
      'Price this feed first and keep its computed strike grid for this epoch.',
      { code: 'gridMismatch' },
    )
}

/** Key the published forecast to its exact epoch and per-unit terms. */
export function offerViewKey(
  epoch: bigint,
  offer: {
    feed: Address
    strikeUsdc: bigint
    ceilingUsdc: bigint
    premiumUsdc: bigint
  },
) {
  return [
    epoch,
    offer.feed.toLowerCase(),
    offer.strikeUsdc,
    offer.ceilingUsdc,
    offer.premiumUsdc,
  ].join(':')
}

function defaultStrikes(
  reference: bigint,
  offsets: readonly bigint[] = [2000n, 4000n, 6000n],
) {
  const tick = reference < 10n * oneUsdc ? 10_000n : oneUsdc
  return offsets.map(
    (offset) => ceilDiv(reference * (basis + offset), basis * tick) * tick,
  )
}

function offerCapReached() {
  return new VaneError(
    'The vault allows 32 offers across all feeds in an epoch.',
    { code: 'VaneVault__OfferLimitReached' },
  )
}

function saleClosed() {
  return new VaneError('This action requires the current sale window.', {
    code: 'saleClosed',
  })
}
