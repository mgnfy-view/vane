import Link from 'next/link'
import { type ReactNode } from 'react'
import { type Address } from 'viem'

import {
  type ReadEpochAveragesReturnType,
  type ReadFeedHistoryReturnType,
  type ReadFeedsReturnType,
} from '@vane/sdk'

import { dateTime, usdc } from '../lib/format'
import { PriceChart } from './PriceChart'
import { StateNotice } from './StateNotice'

/** Choose a registered model and inspect reported prices and completed cover averages. */
export function MarketIndex({
  feeds,
  active,
  history,
  averages,
}: {
  readonly feeds: ReadFeedsReturnType
  readonly active: Address | undefined
  readonly history: ReadFeedHistoryReturnType | undefined
  readonly averages: ReadEpochAveragesReturnType | undefined
}): ReactNode {
  const model = feeds.find(({ feed }) => feed === active)
  const observations = history
  if (!model)
    return (
      <section className="section">
        <div className="sectionHeading">
          <h2>Model prices</h2>
        </div>
        <StateNotice>
          Model prices appear once a feed is registered.
        </StateNotice>
      </section>
    )

  return (
    <section id="price-index" className="section">
      <div className="sectionHeading">
        <h2>Model prices</h2>
        <span>USDC per million output tokens</span>
      </div>
      <div className="grid12 indexGrid">
        <div className="panel modelPanel">
          <h3>Model feeds</h3>
          <ul className="modelList">
            {feeds.map(({ feed, modelId, provider, currentPrice }) => (
              <li key={feed}>
                <Link
                  href={`/market?feed=${feed}#price-index`}
                  aria-current={feed === active ? 'true' : undefined}
                >
                  <span>
                    <strong>{modelId}</strong>
                    <small>{provider}</small>
                  </span>
                  <span className="figure">
                    {usdc(currentPrice)}{' '}
                    <span className="modelArrow" aria-hidden>
                      →
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <figure className="panel indexPanel">
          <figcaption className="indexHeading">
            <div>
              <h3>{model.modelId}</h3>
              <p className="small muted">Reported index price</p>
            </div>
            <p>
              <strong className="figure indexFigure">
                {usdc(model.currentPrice)}
              </strong>{' '}
              <span className="small">USDC</span>
            </p>
          </figcaption>
          {observations?.length ? (
            <>
              <PriceChart
                key={model.feed}
                observations={observations}
                description={`${model.modelId} price history. Latest price ${usdc(model.currentPrice)} USDC per million output tokens.`}
              />
              <div className="chartLabels small muted">
                <span className="figure">
                  {dateTime(observations[0]?.timestampSec ?? 0n)}
                </span>
                <span>
                  {observations.length === 1 ? 'Latest checkpoint' : 'Latest'}
                  {observations.length > 1 && (
                    <span className="figure">
                      {' '}
                      {dateTime(observations.at(-1)?.timestampSec ?? 0n)}
                    </span>
                  )}
                </span>
              </div>
              <details className="checkpoints">
                <summary>View price checkpoints</summary>
                <ul className="historyList">
                  {[...observations]
                    .reverse()
                    .map(({ timestampSec, priceUsdc }, index) => (
                      <li key={`${timestampSec}-${index}`}>
                        <time className="figure">{dateTime(timestampSec)}</time>
                        <span>
                          <strong className="figure">{usdc(priceUsdc)}</strong>{' '}
                          USDC
                        </span>
                      </li>
                    ))}
                </ul>
              </details>
            </>
          ) : (
            <StateNotice>
              Price checkpoints are temporarily unavailable.
            </StateNotice>
          )}
        </figure>
      </div>
      <EpochComparisons averages={averages} />
    </section>
  )
}

function EpochComparisons({
  averages,
}: {
  averages: ReadEpochAveragesReturnType | undefined
}) {
  return (
    <div className="panel epochComparisons">
      <h3>Completed epochs</h3>
      <p className="small muted">
        Cover averages are time-weighted. Strikes are set as offsets from the
        sale-open index.
      </p>
      {!averages && (
        <p className="small">Epoch averages are temporarily unavailable.</p>
      )}
      {averages?.rows.length === 0 && (
        <p className="small">
          The first comparison appears after a cover period ends.
        </p>
      )}
      {averages && averages.rows.length > 0 && (
        <ol>
          {averages.rows.map(
            ({ epoch, saleOpenPriceUsdc, averagePriceUsdc, payout }) => {
              const max = Math.max(
                Number(saleOpenPriceUsdc),
                Number(averagePriceUsdc),
              )
              const width = (value: bigint) =>
                Math.round((1000 * Number(value)) / (max || 1))
              const moveBps =
                saleOpenPriceUsdc > 0n
                  ? ((averagePriceUsdc - saleOpenPriceUsdc) * 10_000n) /
                    saleOpenPriceUsdc
                  : undefined
              return (
                <li key={epoch.toString()}>
                  <div className="decisionHeading">
                    <strong>Epoch {epoch.toString()}</strong>
                    {moveBps !== undefined && (
                      <span className="figure">
                        {moveBps > 0n ? '+' : ''}
                        {Number(moveBps) / 100}%
                      </span>
                    )}
                  </div>
                  <dl className="comparisonBars">
                    <div>
                      <dt>Sale-open index</dt>
                      <dd>
                        <meter
                          min={0}
                          max={1000}
                          value={width(saleOpenPriceUsdc)}
                          aria-hidden
                        />
                        <span>{usdc(saleOpenPriceUsdc)} USDC</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Cover average</dt>
                      <dd>
                        <meter
                          min={0}
                          max={1000}
                          value={width(averagePriceUsdc)}
                          aria-hidden
                        />
                        <span>{usdc(averagePriceUsdc)} USDC</span>
                      </dd>
                    </div>
                  </dl>
                  {payout && (
                    <p className="small">
                      Payouts: {payout.positions}{' '}
                      {payout.positions === 1 ? 'position' : 'positions'} ·{' '}
                      {usdc(payout.amountUsdc)} USDC
                    </p>
                  )}
                </li>
              )
            },
          )}
        </ol>
      )}
      {averages?.payoutUnavailable && (
        <p className="small muted">
          Settlement totals are temporarily unavailable.
        </p>
      )}
    </div>
  )
}
