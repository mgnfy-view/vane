import {
  ArrowDown,
  ArrowUpRight,
  Blocks,
  Clock3,
  Layers3,
  Radio,
} from 'lucide-react'
import Link from 'next/link'
import { type ReactNode } from 'react'
import { getAddress, isAddress } from 'viem'

import {
  type ReadBoardReturnType,
  type ReadFeedsReturnType,
  type ReadIndexReturnType,
  readIndex,
} from '@vane/sdk'

import { CopyPrompt } from '../components/CopyPrompt'
import { RefreshButton } from '../components/RefreshButton'
import { StateNotice } from '../components/StateNotice'
import { dateTime, short, usdc } from '../lib/format'
import { webRuntime } from '../lib/webRuntime'

export const dynamic = 'force-dynamic'

type Search = { readonly feed?: string | string[] }

export default async function Market({
  searchParams,
}: {
  readonly searchParams: Promise<Search>
}): Promise<ReactNode> {
  const runtime = await webRuntime()
  if (runtime.status !== 'ready')
    return (
      <>
        <MarketHeading />
        <StateNotice>{runtime.message}</StateNotice>
      </>
    )

  const { sdk } = runtime
  const { feed: query } = await searchParams
  const feed =
    typeof query === 'string' && isAddress(query)
      ? getAddress(query)
      : undefined

  try {
    const [epoch, feeds] = await Promise.all([
      sdk.read.epoch(),
      sdk.read.feeds(),
    ])
    const selected = feeds.find((entry) => entry.feed === feed)
    const [board, history] = await Promise.all([
      sdk.read.board({ epoch: epoch.epoch }),
      selected
        ? readIndex(sdk.client, { feed: selected.feed, limit: 8 }).catch(
            () => undefined,
          )
        : undefined,
    ])
    const live = board.groups.reduce(
      (sum, group) => sum + group.offers.filter((offer) => offer.live).length,
      0,
    )
    const phase =
      epoch.phase === 1
        ? 'Sales open'
        : epoch.phase === 2
          ? 'Cover active'
          : 'Funding window'
    const cutoff =
      epoch.phase === 1
        ? epoch.coverStart
        : epoch.phase === 2
          ? epoch.coverEnd
          : epoch.saleStart
    const cutoffLabel =
      epoch.phase === 1
        ? 'Sales close'
        : epoch.phase === 2
          ? 'Cover ends'
          : 'Sales open'

    return (
      <>
        <MarketHeading />
        <section className="marketHero" aria-label="Market epoch">
          <div className="heroCopy">
            <span className="heroStatus">
              <i aria-hidden />
              {phase}
            </span>
            <h2>Epoch {epoch.epoch.toString()}</h2>
            <p>
              <Clock3 size={15} aria-hidden />
              {cutoffLabel} {dateTime(cutoff)}
            </p>
          </div>
          <Link href="#offers" className="heroButton">
            View offers <ArrowDown size={16} aria-hidden />
          </Link>
          <div className="heroRings" aria-hidden />
        </section>
        <div className="statsGrid">
          <Stat
            label="Model feeds"
            value={feeds.length}
            icon={<Radio size={18} aria-hidden />}
          />
          <Stat
            label="Live offers"
            value={live}
            icon={<Layers3 size={18} aria-hidden />}
          />
          <Stat
            label="Vaults on board"
            value={board.groups.length}
            icon={<Blocks size={18} aria-hidden />}
          />
        </div>
        <section className="section">
          <div className="sectionHeading">
            <h2>Model prices</h2>
            <span>USDC per million output tokens</span>
          </div>
          {!feeds.length && (
            <StateNotice>
              Model prices appear once a feed is registered.
            </StateNotice>
          )}
          <div className="feedGrid">
            {feeds.map((entry) => (
              <Link
                key={entry.feed}
                href={
                  selected?.feed === entry.feed
                    ? '/#offers'
                    : `/?feed=${entry.feed}#price-history`
                }
                className={`feedCard${selected?.feed === entry.feed ? ' selectedCard' : ''}`}
              >
                <div className="feedIdentity">
                  <span className="feedIcon" aria-hidden>
                    <Radio size={17} />
                  </span>
                  <div>
                    <strong>{entry.modelId}</strong>
                    <small>{entry.provider}</small>
                  </div>
                </div>
                <div className="feedValue">
                  <strong>{usdc(entry.currentPrice)}</strong>
                  <ArrowUpRight size={17} aria-hidden />
                </div>
              </Link>
            ))}
          </div>
          {selected && (
            <PriceHistory history={history} model={selected.modelId} />
          )}
        </section>
        <OfferBoard
          board={board}
          feeds={feeds}
          feed={selected?.feed}
          epoch={epoch.epoch}
        />
      </>
    )
  } catch {
    return (
      <>
        <MarketHeading />
        <StateNotice>
          Market data is unavailable. Check the configured relay and deployment,
          then refresh.
        </StateNotice>
      </>
    )
  }
}

function MarketHeading() {
  return (
    <div className="pageHeading">
      <div>
        <h1>Compute cover market</h1>
        <p>Track model prices and compare underwriting offers.</p>
      </div>
      <RefreshButton />
    </div>
  )
}

function Stat({
  label,
  value,
  icon,
}: {
  label: string
  value: number
  icon: ReactNode
}) {
  return (
    <div className="stat">
      <div className="statLabel">
        {label}
        {icon}
      </div>
      <strong>{value}</strong>
    </div>
  )
}

function PriceHistory({
  history,
  model,
}: {
  history: ReadIndexReturnType | undefined
  model: string
}) {
  return (
    <section id="price-history" className="panel history">
      <div className="sectionHeading">
        <h3>{model} checkpoints</h3>
      </div>
      {history?.observations.length ? (
        <ul className="historyList">
          {history.observations.map(({ timestampSec, priceUsdc }, index) => (
            <li key={`${timestampSec}-${index}`}>
              <time>{dateTime(timestampSec)}</time>
              <strong>{usdc(priceUsdc)} USDC</strong>
            </li>
          ))}
        </ul>
      ) : (
        <StateNotice>
          Price checkpoints are temporarily unavailable.
        </StateNotice>
      )}
    </section>
  )
}

function OfferBoard({
  board,
  feeds,
  feed,
  epoch,
}: {
  board: ReadBoardReturnType
  feeds: ReadFeedsReturnType
  feed: string | undefined
  epoch: bigint
}) {
  const offers = board.groups.flatMap(({ vault, offers }) =>
    offers
      .filter((item) => !feed || item.feed === feed)
      .map((item) => ({ ...item, vault })),
  )
  return (
    <section id="offers" className="section">
      <div className="sectionHeading">
        <div>
          <h2>Offer board</h2>
          <p>
            Strike, ceiling and premium are quoted per million output tokens.
          </p>
        </div>
        {feed && (
          <Link href="/#offers" className="textLink">
            Show all models
          </Link>
        )}
      </div>
      {board.failedVaults.length > 0 && (
        <StateNotice>
          {board.failedVaults.length} vault reads failed. The remaining offers
          are shown below.
        </StateNotice>
      )}
      {!offers.length ? (
        <StateNotice>No offers are posted for this view.</StateNotice>
      ) : (
        <div className="tablePanel">
          <table>
            <caption className="srOnly">
              Cover offers in epoch {epoch.toString()}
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
                <th>
                  <span className="srOnly">MCP</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {offers.map((offer) => {
                const model = feeds.find((entry) => entry.feed === offer.feed)
                const prompt = `Use Vane MCP to quote this offer before buying: model feed ${offer.feed}, vault ${offer.vault}, epoch ${epoch}, strike ${offer.strike}, ceiling ${offer.ceiling}. All prices are in USDC base units. Ask me how many units to cover.`
                return (
                  <tr
                    key={`${offer.vault}-${offer.feed}-${offer.strike}-${offer.ceiling}`}
                  >
                    <td className="primaryCell">
                      {model?.modelId ?? short(offer.feed)}
                    </td>
                    <td className="mono" title={offer.vault}>
                      {short(offer.vault)}
                    </td>
                    <td>{usdc(offer.strike)}</td>
                    <td>{usdc(offer.ceiling)}</td>
                    <td className="primaryCell">
                      {usdc(offer.premiumPerUnit)}
                    </td>
                    <td>{usdc(offer.availableExposure)} USDC</td>
                    <td>
                      <span className={offer.live ? 'pill pillLive' : 'pill'}>
                        {offer.live ? 'Live' : 'Unavailable'}
                      </span>
                    </td>
                    <td>{offer.live && <CopyPrompt prompt={prompt} />}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
