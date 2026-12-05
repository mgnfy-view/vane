import Link from 'next/link'
import { type ReactNode } from 'react'
import { type Address } from 'viem'

import { type ReadBoardReturnType, type ReadFeedsReturnType } from '@vane/sdk'

import { short, usdc } from '../lib/format'
import { CopyPrompt } from './CopyPrompt'
import { ScrollableTable } from './ScrollableTable'
import { StateNotice } from './StateNotice'

/** A vault quote with its publishing vault address. */
export type MarketOffer =
  ReadBoardReturnType['groups'][number]['offers'][number] & {
    /** Vault publishing the offer. */
    readonly vault: Address
  }

/** Compare actual quote terms and copy a selected offer to Vane MCP. */
export function OfferBoard({
  offers,
  feeds,
  selectedFeed,
  failedVaults,
  epoch,
}: {
  readonly offers: readonly MarketOffer[]
  readonly feeds: ReadFeedsReturnType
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
          <h2>Offer board</h2>
          <p>Strike, ceiling and premium in USDC per million output tokens.</p>
        </div>
        {selectedFeed && (
          <Link href="/market#offers" className="textLink">
            Show all models <span aria-hidden>→</span>
          </Link>
        )}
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
                <th>Model</th>
                <th>Vault</th>
                <th>Strike</th>
                <th>Ceiling</th>
                <th>Premium</th>
                <th>Capacity</th>
                <th>Status</th>
                <th>Vane MCP</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((offer) => {
                const model = feeds.find(({ feed }) => feed === offer.feed)
                const prompt = `Use the vane-buyer skill to decide whether to hedge ${model?.modelId ?? offer.feed} for epoch ${epoch}. My expected usage is ___ units.`
                return (
                  <tr
                    key={`${offer.vault}-${offer.feed}-${offer.strike}-${offer.ceiling}`}
                  >
                    <td className="primaryCell">
                      {model?.modelId ?? short(offer.feed)}
                    </td>
                    <td className="figure" title={offer.vault}>
                      {short(offer.vault)}
                    </td>
                    <td className="figure">
                      <Link
                        href={`/market?feed=${offer.feed}&strike=${offer.strike}#epoch-comparisons`}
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
                    <td>
                      <span className={offer.live ? 'pill pillSale' : 'pill'}>
                        {offer.live ? 'Live' : 'Unavailable'}
                      </span>
                    </td>
                    <td>
                      {offer.live && (
                        <CopyPrompt prompt={prompt} label="Copy buyer prompt" />
                      )}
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
