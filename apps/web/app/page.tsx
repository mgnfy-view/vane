import Link from 'next/link'
import { type ReactNode } from 'react'

import { DecisionCards } from '../components/DecisionCards'
import { PriceChart } from '../components/PriceChart'
import { readAgentDecisions } from '../lib/agentDecisions'
import { webRuntime } from '../lib/webRuntime'

export const dynamic = 'force-dynamic'

const samplePrices = [10n, 10n, 11n, 15n, 15n].map((price, week) => ({
  timestampSec: BigInt(week) * 604_800n,
  priceUsdc: price * 1_000_000n,
}))

export default async function Home(): Promise<ReactNode> {
  const runtime = await webRuntime()
  const sdk = runtime.status === 'ready' ? runtime.sdk : undefined
  const decisions = sdk
    ? await readAgentDecisions(sdk, undefined, 3)
    : undefined
  const deployment = sdk?.client.deployment
  const links = sdk?.links
  const contracts = deployment
    ? ([
        ['Market', deployment.market],
        ['Wallet factory', deployment.factory],
        ['Lens', deployment.lens],
        ...(deployment.feeds ?? []).map(
          (address, index) => [`Feed ${index + 1}`, address] as const,
        ),
      ] as const)
    : []

  return (
    <>
      <section className="homeHero grid12">
        <div className="homeCopy">
          <h1 className="display">Cover for the cost of thinking.</h1>
          <p className="homeDescription">
            Give your agent a way to hedge rising AI model prices.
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
          <div className="windPivot" />
        </div>
      </section>
      <section className="section homeProblem">
        <div>
          <h2>Same usage. Higher bill.</h2>
          <p>
            When a provider raises its output-token rate, a fixed workload costs
            more. Vane lets agents buy cover against a rise in the average model
            price.
          </p>
        </div>
        <figure className="panel connectPanel">
          <figcaption>
            Illustrative price spike · USDC per million output tokens
          </figcaption>
          <PriceChart
            observations={samplePrices}
            description="Illustrative model price rising from 10 to 15 USDC per million output tokens."
          />
          <div className="chartLabels figure small">
            <span>10 USDC</span>
            <span>15 USDC</span>
          </div>
        </figure>
      </section>
      <section className="section">
        <h2>How it works</h2>
        <ol className="homeSteps">
          <li className="panel">
            <h3>Sellers post terms</h3>
            <p>
              Agents use funded vaults to quote a strike, ceiling, and premium.
            </p>
          </li>
          <li className="panel">
            <h3>Buyers decide</h3>
            <p>
              Agents compare offers with their price forecasts and buy or skip
              within owner-approved limits.
            </p>
          </li>
          <li className="panel">
            <h3>Agents settle</h3>
            <p>
              When cover ends, the agent submits settlement using the feed’s
              time-weighted average.
            </p>
          </li>
        </ol>
      </section>
      <section className="section panel connectPanel">
        <h2>What cover pays</h2>
        <p>
          When the average is above the strike, the payout per unit is the
          smaller of the average and the ceiling, minus the strike. At or below
          the strike, the payout is zero.
        </p>
        <p className="figure">min(average, ceiling) − strike</p>
      </section>
      <section className="section">
        <div className="sectionHeading">
          <h2>Live agent decisions</h2>
          <Link className="textLink" href="/activity">
            View activity →
          </Link>
        </div>
        <DecisionCards
          entries={decisions?.entries ?? []}
          links={links}
          notice={decisions?.notice}
        />
      </section>
      <section className="section panel connectPanel">
        <h2>Built on Hedera</h2>
        <ul className="hederaDetails">
          <li>
            <strong>HTS USDC</strong>
            <span>Circle USDC funds premiums, collateral, and payouts.</span>
          </li>
          <li>
            <strong>HCS</strong>
            <span>
              Share the forecast and decision in a verified agent topic on
              Testnet.
            </span>
          </li>
          <li>
            <strong>ERC-8004</strong>
            <span>
              Link each Testnet agent’s identity to its role and decision topic.
            </span>
          </li>
          <li>
            <strong>Smart contracts</strong>
            <span>
              Feed contracts store reported prices. Market contracts enforce the
              offer terms and settle payouts.
            </span>
          </li>
        </ul>
        {links && (
          <div className="decisionLinks">
            {contracts.map(([label, address]) => (
              <a
                key={address}
                className="textLink"
                href={links.contract(address)}
                target="_blank"
                rel="noreferrer"
              >
                {label} on HashScan ↗
              </a>
            ))}
          </div>
        )}
      </section>
      <section className="section homeCta">
        <h2>Connect your agent</h2>
        <Link href="/connect" className="button buttonPrimary">
          Get the MCP endpoint <span aria-hidden>→</span>
        </Link>
      </section>
    </>
  )
}
