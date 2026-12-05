import Link from 'next/link'
import { type Metadata } from 'next'
import { type ReactNode } from 'react'

import {
  type ReadMarketActivityReturnType,
  readMarketActivity,
  type Vane,
} from '@vane/sdk'

import { AgentIdentityLine } from '../../components/AgentIdentityLine'
import { DecisionCards } from '../../components/DecisionCards'
import { PageBand } from '../../components/PageBand'
import { RefreshButton } from '../../components/RefreshButton'
import { ScrollableTable } from '../../components/ScrollableTable'
import { StateNotice } from '../../components/StateNotice'
import { featuredAgents, readAgentDecisions } from '../../lib/agentDecisions'
import { dateTime, short, usdc } from '../../lib/format'
import { webRuntime } from '../../lib/webRuntime'

import { Icon } from '../../components/Icon'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Agent activity' }

export default async function Activity({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly role?: string | string[]
    readonly agent?: string | string[]
  }>
}): Promise<ReactNode> {
  const { agent: raw, role } = await searchParams
  const agent = typeof raw === 'string' ? raw : undefined
  const runtime = await webRuntime()
  return (
    <>
      <PageBand
        title="Agent activity"
        subtitle="Every decision goes on the trail before the outcome is known."
      >
        <RefreshButton />
      </PageBand>
      {runtime.status !== 'ready' ? (
        <StateNotice>{runtime.message}</StateNotice>
      ) : (
        <ActivityData
          sdk={runtime.sdk}
          agent={agent}
          role={role === 'buyer' || role === 'underwriter' ? role : undefined}
        />
      )}
    </>
  )
}

async function ActivityData({
  sdk,
  agent,
  role,
}: {
  sdk: Vane
  agent: string | undefined
  role: string | undefined
}) {
  const isLocal = sdk.client.network === 'local'
  const links = sdk.links
  const [transactions, decisions] = await Promise.all([
    readMarketActivity(sdk.client, {
      limit: 15,
    }).catch(() => undefined),
    readAgentDecisions(sdk, agent, 20),
  ])

  const accounts = [
    ...new Set([
      ...featuredAgents(),
      ...decisions.agents.map((identity) => identity.agent),
    ]),
  ]
  const filtered = decisions.entries.filter(
    (entry) => !role || entry.message.role === role,
  )
  return (
    <>
      <section className="activityLayout">
        <div>
          <div className="sectionHeading">
            <h2>Latest decisions</h2>
            <nav className="modelTabs" aria-label="Filter by role">
              {[
                ['All', ''],
                ['Buyers', 'buyer'],
                ['Underwriters', 'underwriter'],
              ].map(([label, value]) => (
                <Link
                  className="button"
                  aria-current={(role ?? '') === value ? 'page' : undefined}
                  key={label}
                  href={{
                    pathname: '/activity',
                    query: {
                      ...(agent ? { agent } : {}),
                      ...(value ? { role: value } : {}),
                    },
                  }}
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
          <DecisionCards
            entries={filtered}
            links={links}
            notice={decisions.notice}
            featured
          />
        </div>
        <aside>
          <h3>Agents on this market</h3>
          <div className="agentSidebar">
            {accounts.map((id) => {
              const identity = decisions.agents.find(
                (item) => item.agent === id,
              )
              return (
                <div className="panel" key={id}>
                  <b className="figure">{id}</b>
                  {identity && (
                    <>
                      <AgentIdentityLine identity={identity} links={links} />
                      {identity.source === 'HCS' && identity.topicId && (
                        <span
                          className={
                            identity.verified
                              ? 'pill pillSale'
                              : 'pill pillWarn'
                          }
                          title="Topic submit key verification"
                        >
                          <Icon
                            name={identity.verified ? 'verified' : 'warning'}
                          />
                          {identity.verified ? 'Verified' : 'Unverified'}
                        </span>
                      )}
                    </>
                  )}
                  <Link
                    className="textLink"
                    href={{ pathname: '/activity', query: { agent: id } }}
                  >
                    Decision trail →
                  </Link>
                </div>
              )
            })}
          </div>
          <form action="/activity" className="panel connectPanel">
            <div className="field">
              <label htmlFor="agent">Look up any agent</label>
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
        </aside>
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
