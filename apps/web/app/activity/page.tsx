import { type Metadata } from 'next'
import { type ReactNode } from 'react'
import { isAddress, isHash } from 'viem'

import {
  type DecisionTrailEntry,
  type ReadMarketActivityReturnType,
  readDecisionProfile,
  readDecisionTopic,
  readDecisionTrail,
  readMarketActivity,
  type Vane,
  verifyDecisionTopic,
} from '@vane/sdk'

import { MarketNavigation } from '../../components/MarketNavigation'
import { RefreshButton } from '../../components/RefreshButton'
import { ScrollableTable } from '../../components/ScrollableTable'
import { StateNotice } from '../../components/StateNotice'
import { dateTime, short, usdc } from '../../lib/format'
import { webRuntime } from '../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Agent activity' }

const decisionLabels = {
  buy: 'Buy cover',
  skip: 'Skip cover',
  proposal: 'Owner proposal',
  reprice: 'Post a price',
  pause: 'Pause sales',
  settle: 'Settle cover',
  review: 'Review',
  rejected: 'Declined',
  usage: 'Usage profile',
  guidance: 'Owner guidance',
  desk: 'Seller desk settings',
}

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
      <MarketNavigation current="/activity" />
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
    lookupDecisions(sdk, agent),
  ])

  return (
    <>
      <section>
        <div className="sectionHeading">
          <h2>Market transactions</h2>
          <span>{isLocal ? 'Local chain' : 'Past 7 days'}</span>
        </div>
        <Transactions entries={transactions} links={links} />
      </section>
      <section className="section">
        <div className="sectionHeading">
          <h2>HCS decision trail</h2>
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
        {'message' in decisions || !links ? (
          <StateNotice>
            {'message' in decisions
              ? decisions.message
              : 'HCS is available on Hedera Testnet.'}
          </StateNotice>
        ) : (
          <div className="panel">
            <div className="panelHeading">
              <h3>{decisions.uaid}</h3>
              <a
                className="textLink activityLink"
                href={links.topic(decisions.topicId)}
                target="_blank"
                rel="noreferrer"
              >
                View topic <span aria-hidden>↗</span>
              </a>
            </div>
            <ol className="hcsList">
              {decisions.entries.map(({ sequence, timestamp, message }) => (
                <li key={sequence.toString()}>
                  <div className="decisionHeading">
                    <h3>
                      {message.kind === 'profile'
                        ? 'Agent profile'
                        : decisionLabels[message.kind]}
                    </h3>
                    <time className="small muted figure">
                      {dateTime(timestamp)}
                    </time>
                  </div>
                  <p>
                    {message.kind === 'profile'
                      ? `${message.uaid} · ${message.role}`
                      : message.summary}
                  </p>
                  {message.kind !== 'profile' &&
                    message.tx &&
                    isHash(message.tx) && (
                      <a
                        className="textLink"
                        target="_blank"
                        rel="noreferrer"
                        href={links.tx(message.tx)}
                      >
                        View transaction <span aria-hidden>↗</span>
                      </a>
                    )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>
    </>
  )
}

async function lookupDecisions(sdk: Vane, agent: string | undefined) {
  const { mirror } = sdk
  if (!mirror)
    return {
      message: 'HCS decisions are available with a Hedera Testnet deployment.',
    }
  if (!agent)
    return {
      message:
        'Enter an agent account to find the audit topic in its Hedera memo.',
    }
  if (!isAddress(agent) && !/^0\.0\.[1-9]\d*$/.test(agent))
    return { message: 'Enter a valid Hedera account ID or EVM address.' }

  try {
    const topicId = await readDecisionTopic(mirror, { agent })
    if (!topicId)
      return { message: 'This agent has not published a decision topic.' }
    if (!(await verifyDecisionTopic(mirror, { agent, topicId })))
      return {
        message:
          'The topic submit key could not be verified against the agent account.',
      }
    const profile = await readDecisionProfile(mirror, { topicId })
    if (profile.status === 'settingUp')
      return {
        message:
          'The agent is setting up its topic. The profile will appear after Mirror Node indexing.',
      }
    const entries: DecisionTrailEntry[] = []
    for await (const entry of readDecisionTrail(mirror, { topicId })) {
      entries.push(entry)
      if (entries.length === 20) break
    }
    return { topicId, uaid: profile.profile.uaid, entries }
  } catch {
    return { message: 'The decision trail is temporarily unavailable.' }
  }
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
