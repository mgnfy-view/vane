import Link from 'next/link'
import { type ReactNode } from 'react'
import { type Address } from 'viem'

import { type ReadFeedsReturnType, type ReadIndexReturnType } from '@vane/sdk'

import { dateTime, short, usdc } from '../lib/format'
import { type MarketOffer } from './OfferBoard'
import { PriceChart } from './PriceChart'
import { StateNotice } from './StateNotice'

/** Choose a registered model and inspect reported prices against a posted offer. */
export function MarketIndex({
  feeds,
  active,
  history,
  reference,
}: {
  readonly feeds: ReadFeedsReturnType
  readonly active: Address | undefined
  readonly history: ReadIndexReturnType | undefined
  readonly reference: MarketOffer | undefined
}): ReactNode {
  const model = feeds.find(({ feed }) => feed === active)
  const observations = history?.observations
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
                observations={[...observations].reverse()}
                band={
                  reference && {
                    strike: reference.strike,
                    ceiling: reference.ceiling,
                  }
                }
                description={`${model.modelId} reported price across ${observations.length} checkpoints. Latest price ${usdc(model.currentPrice)} USDC per million output tokens.${reference ? ` Reference offer strike ${usdc(reference.strike)} and ceiling ${usdc(reference.ceiling)} USDC.` : ''}`}
              />
              <div className="chartLabels small muted">
                <span className="figure">
                  {dateTime(observations.at(-1)?.timestampSec ?? 0n)}
                </span>
                <span>
                  {observations.length === 1 ? 'Latest checkpoint' : 'Latest'}
                  {observations.length > 1 && (
                    <span className="figure">
                      {' '}
                      {dateTime(observations[0]?.timestampSec ?? 0n)}
                    </span>
                  )}
                </span>
              </div>
              {reference && (
                <div className="bandLegend small">
                  <span>
                    Strike{' '}
                    <strong className="figure">{usdc(reference.strike)}</strong>
                  </span>
                  <span>
                    Ceiling{' '}
                    <strong className="figure">
                      {usdc(reference.ceiling)}
                    </strong>
                  </span>
                  <span title={reference.vault}>
                    Reference vault{' '}
                    <strong className="figure">{short(reference.vault)}</strong>
                  </span>
                </div>
              )}
              <details className="checkpoints">
                <summary>View price checkpoints</summary>
                <ul className="historyList">
                  {observations.map(({ timestampSec, priceUsdc }, index) => (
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
    </section>
  )
}
