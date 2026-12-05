import Link from 'next/link'
import { type ReactNode } from 'react'
import { type Address } from 'viem'

import { type ReadBoardReturnType } from '@vane/sdk'

import { short, usdc } from '../lib/format'
import { ScrollableTable } from './ScrollableTable'
import { StateNotice } from './StateNotice'

/** A vault quote with its publishing vault address. */
type MarketOffer = ReadBoardReturnType['groups'][number]['offers'][number] & {
  /** Vault publishing the offer. */
  readonly vault: Address
}

/** Compare actual quote terms and copy a selected offer to Vane MCP. */
export function OfferBoard({
  offers,
  strike,
  selectedFeed,
  failedVaults,
  epoch,
}: {
  readonly offers: readonly MarketOffer[]
  readonly strike: bigint | undefined
  readonly selectedFeed: Address | undefined
  readonly failedVaults: number
  readonly epoch: bigint
}): ReactNode {
  const visible = selectedFeed
    ? offers.filter(({ feed }) => feed === selectedFeed)
    : offers

  return (
    <section id="offers" className="section">
      <div className="sectionHeading">
        <div>
          <h2>Offers for epoch {epoch.toString()}</h2>
          <p>
            Select a strike to compare it with past epochs. Prices and capacity
            in USDC.
          </p>
        </div>
      </div>
      {failedVaults > 0 && (
        <StateNotice warning>
          <span className="figure">{failedVaults}</span>{' '}
          {failedVaults === 1 ? 'vault is' : 'vaults are'} unavailable. Offers
          from other vaults are shown below.
        </StateNotice>
      )}
      {visible.length ? (
        <ScrollableTable label="Cover offers">
          <table>
            <caption className="srOnly">
              Cover offers for epoch {epoch.toString()}
            </caption>
            <thead>
              <tr>
                <th>Vault</th>
                <th>Strike</th>
                <th>Ceiling</th>
                <th>Premium</th>
                <th>Capacity</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((offer) => {
                return (
                  <tr
                    className={
                      strike === offer.strike ? 'chosenRow' : undefined
                    }
                    key={`${offer.vault}-${offer.feed}-${offer.strike}-${offer.ceiling}`}
                  >
                    <td className="figure" title={offer.vault}>
                      {short(offer.vault)}
                    </td>
                    <td className="figure">
                      <Link
                        href={`/market?feed=${offer.feed}&strike=${offer.strike}&ceiling=${offer.ceiling}#epoch-comparisons`}
                        aria-label={`Compare strike ${usdc(offer.strike)} USDC with historical averages`}
                      >
                        {usdc(offer.strike)}
                      </Link>
                    </td>
                    <td className="figure">{usdc(offer.ceiling)}</td>
                    <td className="figure">{usdc(offer.premiumPerUnit)}</td>
                    <td>
                      <span className="figure">
                        {usdc(offer.availableExposure)}
                      </span>{' '}
                      USDC
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </ScrollableTable>
      ) : (
        <StateNotice>No offers are posted for this view.</StateNotice>
      )}
    </section>
  )
}
