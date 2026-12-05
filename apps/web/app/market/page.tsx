import { type Metadata } from 'next'
import { type ReactNode } from 'react'
import { getAddress, isAddress } from 'viem'

import { type ReadEpochReturnType, readFeedHistory } from '@vane/sdk'

import { CopyPrompt } from '../../components/CopyPrompt'
import { PageBand } from '../../components/PageBand'
import { MarketIndex, EpochComparisons } from '../../components/MarketIndex'
import { OfferBoard } from '../../components/OfferBoard'
import { RefreshButton } from '../../components/RefreshButton'
import { StateNotice } from '../../components/StateNotice'
import { dateTime } from '../../lib/format'
import { webRuntime } from '../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Market' }

type Search = {
  readonly feed?: string | string[]
  readonly vault?: string | string[]
  readonly ceiling?: string | string[]
  readonly strike?: string | string[]
}

export default async function Market({
  searchParams,
}: {
  readonly searchParams: Promise<Search>
}): Promise<ReactNode> {
  const runtime = await webRuntime()

  return (
    <>
      {runtime.status === 'ready' ? (
        <MarketData runtime={runtime} search={await searchParams} />
      ) : (
        <>
          <MarketBand />
          <StateNotice>{runtime.message}</StateNotice>
        </>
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
    const [epoch, feeds, head] = await Promise.all([
      sdk.read.epoch(),
      sdk.read.feeds(),
      sdk.client.publicClient.getBlock(),
    ])
    const selectedFeed = feeds.find(({ feed }) => feed === query)?.feed
    const active = selectedFeed ?? feeds[0]?.feed
    const duration = epoch.coverEnd - epoch.coverStart
    const priorPeriods = epoch.epoch < 2n ? epoch.epoch : 2n
    const fromSec =
      head.timestamp < epoch.saleStart
        ? 0n
        : epoch.saleStart - priorPeriods * duration
    const [board, averages, history] = await Promise.all([
      sdk.read.board({ epoch: epoch.epoch }),
      active
        ? sdk.read.epochAverages({ feed: active }).catch(() => undefined)
        : undefined,
      active
        ? readFeedHistory(sdk.client, { feed: active, fromSec }).catch(
            () => undefined,
          )
        : undefined,
    ])
    const offers = board.groups.flatMap(({ vault, offers }) =>
      offers.map((offer) => ({ ...offer, vault })),
    )
    const live = offers.filter(({ live }) => live)
    const quotes = live.filter((offer) => offer.feed === active)
    const selected = quotes.find(
      (offer) =>
        offer.strike.toString() === search.strike &&
        (search.vault === undefined || offer.vault === search.vault) &&
        (search.ceiling === undefined ||
          offer.ceiling.toString() === search.ceiling),
    )
    const strikes = [...new Set(quotes.map((offer) => offer.strike))].sort(
      (a, b) => (a > b ? -1 : a < b ? 1 : 0),
    )
    const model = feeds.find((feed) => feed.feed === active)
    const prompt =
      model &&
      `Use the vane-buyer skill to decide whether to hedge ${model.modelId} for epoch ${epoch.epoch}. My expected usage is ___ units.`
    return (
      <>
        <MarketBand epoch={epoch} />
        <MarketIndex
          feeds={feeds}
          active={active}
          history={history}
          strikes={strikes}
          covered={selected ? [selected.strike, selected.ceiling] : undefined}
        />
        <OfferBoard
          offers={quotes}
          selected={selected}
          failedVaults={board.failedVaults.length}
          epoch={epoch.epoch}
        />
        <EpochComparisons averages={averages} strike={selected?.strike} />
        {prompt && (
          <section className="panel promptBand">
            <div>
              <h2>Let your agent decide</h2>
              <p>{prompt}</p>
            </div>
            <CopyPrompt label="Copy prompt" prompt={prompt} />
          </section>
        )}
      </>
    )
  } catch {
    return (
      <>
        <MarketBand />
        <StateNotice warning>
          Market data is unavailable. Check the deployment and relay, then
          refresh.
        </StateNotice>
      </>
    )
  }
}

function MarketBand({ epoch }: { epoch?: ReadEpochReturnType }) {
  return (
    <PageBand
      title="Market"
      subtitle="Underwriter vaults quote insurance on each LLM’s price."
    >
      {epoch && (
        <>
          <div>
            Sale closes
            <strong className="figure">{dateTime(epoch.coverStart)}</strong>
          </div>
          <div>
            Cover period
            <strong className="figure">
              {dateTime(epoch.coverStart)} – {dateTime(epoch.coverEnd)}
            </strong>
          </div>
        </>
      )}
      <RefreshButton />
    </PageBand>
  )
}
