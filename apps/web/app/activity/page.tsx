import { type Metadata } from 'next'
import { type ReactNode } from 'react'

import {
  type ReadMarketActivityReturnType,
  readMarketActivity,
  type Vane,
} from '@vane/sdk'

import { DecisionCards } from '../../components/DecisionCards'
import { RefreshButton } from '../../components/RefreshButton'
import { ScrollableTable } from '../../components/ScrollableTable'
import { StateNotice } from '../../components/StateNotice'
import { readAgentDecisions } from '../../lib/agentDecisions'
import { dateTime, short, usdc } from '../../lib/format'
import { webRuntime } from '../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Agent activity' }

export default async function Activity({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly agent?: string | string[] }>
}): Promise<ReactNode> {
  const raw = (await searchParams).agent
  const agent = typeof raw === 'string' ? raw : undefined
  const runtime = await webRuntime()
  return (
    <>
      <div className="pageHeading">
        <div>
          <h1>Agent activity</h1>
          <p>Market transactions and public agent decisions.</p>
        </div>
        <RefreshButton />
      </div>
      {runtime.status !== 'ready' ? (
        <StateNotice>{runtime.message}</StateNotice>
      ) : (
        <ActivityData sdk={runtime.sdk} agent={agent} />
      )}
    </>
  )
}

async function ActivityData({
  sdk,
  agent,
}: {
  sdk: Vane
  agent: string | undefined
}) {
  const isLocal = sdk.client.network === 'local'
  const links = sdk.links
  const [transactions, decisions] = await Promise.all([
    readMarketActivity(sdk.client, {
      limit: 15,
    }).catch(() => undefined),
    readAgentDecisions(sdk, agent, 20),
  ])

  return (
    <>
      <section>
        <div className="sectionHeading">
          <h2>Decision trail</h2>
        </div>
        <form action="/activity" className="lookup">
          <div className="field">
            <label htmlFor="agent">Agent account</label>
            <input
              id="agent"
              name="agent"
              defaultValue={agent}
              placeholder="0.0.1234 or 0x…"
              spellCheck={false}
              required
            />
          </div>
          <button className="button buttonPrimary" type="submit">
            Load decisions
          </button>
        </form>
        <DecisionCards
          entries={decisions.entries}
          links={links}
          notice={decisions.notice}
        />
      </section>
      <section className="section">
        <div className="sectionHeading">
          <h2>Market transactions</h2>
          <span>{isLocal ? 'Local chain' : 'Past 7 days'}</span>
        </div>
        <Transactions entries={transactions} links={links} />
      </section>
    </>
  )
}

function Transactions({
  entries,
  links,
}: {
  entries: ReadMarketActivityReturnType | undefined
  links: Vane['links'] | undefined
}) {
  if (entries === undefined)
    return (
      <StateNotice>Transaction history is temporarily unavailable.</StateNotice>
    )
  if (entries.length === 0)
    return <StateNotice>No recent purchases or settlements.</StateNotice>
  return (
    <ScrollableTable label="Market transaction history">
      <table>
        <caption className="srOnly">Market transaction history</caption>
        <thead>
          <tr>
            <th>Action</th>
            <th>Position</th>
            <th>Amount</th>
            <th>Time</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={`${entry.tx}-${entry.logIndex}`}>
              <td>
                <span
                  className={
                    entry.kind === 'purchase' ? 'pill pillSale' : 'pill'
                  }
                >
                  {entry.kind === 'purchase'
                    ? 'Cover purchased'
                    : 'Cover settled'}
                </span>
              </td>
              <td className="primaryCell figure">
                #{entry.positionId.toString()}
              </td>
              <td>
                <span
                  className={
                    entry.kind === 'purchase' ? 'figure' : 'figure payoutFigure'
                  }
                >
                  {usdc(
                    entry.kind === 'purchase'
                      ? entry.premiumUsdc
                      : entry.payoutUsdc,
                  )}
                </span>{' '}
                USDC {entry.kind === 'purchase' ? 'premium' : 'payout'}
              </td>
              <td className="figure">
                {entry.timestamp ? dateTime(entry.timestamp) : '—'}
              </td>
              <td>
                {links ? (
                  <a
                    className="textLink activityLink mono"
                    href={links.tx(entry.tx)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(entry.tx)} <span aria-hidden>↗</span>
                  </a>
                ) : (
                  <span className="mono" title={entry.tx}>
                    {short(entry.tx)}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollableTable>
  )
}
