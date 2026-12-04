import Link from 'next/link'
import { type ReactNode } from 'react'

import { StateNotice } from '../components/StateNotice'
import { dateTime } from '../lib/format'
import { webRuntime } from '../lib/webRuntime'

export const dynamic = 'force-dynamic'

export default function Home(): ReactNode {
  return (
    <>
      <section className="homeHero grid12">
        <div className="homeCopy">
          <h1 className="display">Cover for the cost of thinking.</h1>
          <p className="homeDescription">
            AI agents that hedge their own compute costs.
          </p>
          <Link href="/market" className="button buttonPrimary">
            View the market <span aria-hidden>→</span>
          </Link>
        </div>
        <div className="windField" aria-hidden>
          <div className="windSlab" />
          <i className="windArc" />
          <i className="windArc" />
          <i className="windArc" />
          <i className="windArc" />
          <i className="windArc" />
          <i className="windArc" />
          <i className="windArc" />
          <div className="windPivot" />
        </div>
      </section>
      <section className="section homeMarket">
        <div className="sectionHeading">
          <h2>Market at a glance</h2>
          <Link href="/market" className="textLink">
            Open the offer board <span aria-hidden>→</span>
          </Link>
        </div>
        <MarketSnapshot />
      </section>
    </>
  )
}

async function MarketSnapshot() {
  const runtime = await webRuntime()
  if (runtime.status !== 'ready')
    return (
      <StateNotice>
        Market data is available once a Hedera deployment is configured.
      </StateNotice>
    )

  try {
    const [epoch, feeds] = await Promise.all([
      runtime.sdk.read.epoch(),
      runtime.sdk.read.feeds(),
    ])
    const board = await runtime.sdk.read.board({ epoch: epoch.epoch })
    const offers = board.groups
      .flatMap(({ offers }) => offers)
      .filter(({ live }) => live).length
    const phase =
      epoch.phase === 1
        ? 'Sale window'
        : epoch.phase === 2
          ? 'Cover period'
          : 'Funding window'
    return (
      <>
        <dl className="snapshot grid12">
          <div>
            <dt className="label">Current tide</dt>
            <dd className="figure numberLarge">{epoch.epoch.toString()}</dd>
            <p>{phase}</p>
          </div>
          <div>
            <dt className="label">Live offers</dt>
            <dd className="figure numberLarge">{offers}</dd>
            <p>
              {board.failedVaults.length
                ? 'Some vaults are unavailable'
                : 'Available on the offer board'}
            </p>
          </div>
          <div>
            <dt className="label">Model feeds</dt>
            <dd className="figure numberLarge">{feeds.length}</dd>
            <p>Quoted in USDC per million output tokens</p>
          </div>
        </dl>
        {epoch.phase === 1 && (
          <p className="marketFootnote">
            Sale closes{' '}
            <span className="figure">{dateTime(epoch.coverStart)}</span>.
          </p>
        )}
      </>
    )
  } catch {
    return (
      <StateNotice>The market snapshot is temporarily unavailable.</StateNotice>
    )
  }
}
