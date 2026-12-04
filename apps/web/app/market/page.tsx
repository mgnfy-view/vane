import { type Metadata } from 'next'
import { type ReactNode } from 'react'
import { getAddress, isAddress } from 'viem'

import { type ReadEpochReturnType, readIndex } from '@vane/sdk'

import { MarketIndex } from '../../components/MarketIndex'
import { MarketNavigation } from '../../components/MarketNavigation'
import { OfferBoard } from '../../components/OfferBoard'
import { RefreshButton } from '../../components/RefreshButton'
import { StateNotice } from '../../components/StateNotice'
import { dateTime } from '../../lib/format'
import { webRuntime } from '../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Market' }

type Search = { readonly feed?: string | string[] }

export default async function Market({
  searchParams,
}: {
  readonly searchParams: Promise<Search>
}): Promise<ReactNode> {
  const runtime = await webRuntime()

  return (
    <>
      <MarketNavigation current="/market" />
      <header className="pageHeading">
        <div>
          <h1>Market</h1>
          <p>Compare compute cover from competing vaults.</p>
        </div>
        <RefreshButton />
      </header>
      {runtime.status === 'ready' ? (
        <MarketData runtime={runtime} search={await searchParams} />
      ) : (
        <StateNotice>{runtime.message}</StateNotice>
      )}
    </>
  )
}

async function MarketData({
  runtime,
  search,
}: {
  runtime: Extract<Awaited<ReturnType<typeof webRuntime>>, { status: 'ready' }>
  search: Search
}) {
  const { sdk } = runtime
  const query =
    typeof search.feed === 'string' && isAddress(search.feed)
      ? getAddress(search.feed)
      : undefined

  try {
    const [epoch, feeds] = await Promise.all([
      sdk.read.epoch(),
      sdk.read.feeds(),
    ])
    const selectedFeed = feeds.find(({ feed }) => feed === query)?.feed
    const active = selectedFeed ?? feeds[0]?.feed
    const [board, history] = await Promise.all([
      sdk.read.board({ epoch: epoch.epoch }),
      active
        ? readIndex(sdk.client, { feed: active, limit: 12 }).catch(
            () => undefined,
          )
        : undefined,
    ])
    const offers = board.groups.flatMap(({ vault, offers }) =>
      offers.map((offer) => ({ ...offer, vault })),
    )
    const live = offers.filter(({ live }) => live)
    const reference = live.find(({ feed }) => feed === active)

    return (
      <>
        <div className="grid12 marketSummary">
          <TidePanel epoch={epoch} />
          <dl className="marketNumbers panel">
            <div>
              <dt className="label">Live offers</dt>
              <dd className="figure numberLarge">{live.length}</dd>
            </div>
            <div>
              <dt className="label">Model feeds</dt>
              <dd className="figure numberLarge">{feeds.length}</dd>
            </div>
            <div>
              <dt className="label">Vaults read</dt>
              <dd className="figure numberLarge">{board.groups.length}</dd>
            </div>
          </dl>
        </div>
        <OfferBoard
          offers={offers}
          feeds={feeds}
          selectedFeed={selectedFeed}
          failedVaults={board.failedVaults.length}
          epoch={epoch.epoch}
        />
        <MarketIndex
          feeds={feeds}
          active={active}
          history={history}
          reference={reference}
        />
      </>
    )
  } catch {
    return (
      <StateNotice warning>
        Market data is unavailable. Check the deployment and relay, then
        refresh.
      </StateNotice>
    )
  }
}

function TidePanel({ epoch }: { epoch: ReadEpochReturnType }) {
  const isSale = epoch.phase === 1
  const isCover = epoch.phase === 2
  const cutoff = isSale
    ? epoch.coverStart
    : isCover
      ? epoch.coverEnd
      : epoch.saleStart
  const remainingSec = cutoff - BigInt(Math.floor(Date.now() / 1000))
  const endsSoon = isSale && remainingSec > 0n && remainingSec <= 900n

  return (
    <section className="panel tidePanel" aria-label="Current tide">
      <div>
        <p className="label">Current tide</p>
        <strong className="figure numberLarge">{epoch.epoch.toString()}</strong>
      </div>
      <div className="tideTiming">
        <span
          className={
            isSale ? 'pill pillSale' : isCover ? 'pill pillCover' : 'pill'
          }
        >
          {isSale ? 'Sale window' : isCover ? 'Cover period' : 'Funding window'}
        </span>
        {endsSoon ? (
          <p className="warning">
            Closes in{' '}
            <span className="figure">
              {remainingSec / 60n}:
              {(remainingSec % 60n).toString().padStart(2, '0')}
            </span>
          </p>
        ) : (
          <p>
            {isSale ? 'Sale closes' : isCover ? 'Cover ends' : 'Sale opens'}{' '}
            <span className="figure">{dateTime(cutoff)}</span>
          </p>
        )}
        {epoch.settlementOpen && (
          <p>
            Settling tide{' '}
            <span className="figure">{epoch.settlementEpoch.toString()}</span>
          </p>
        )}
      </div>
    </section>
  )
}
