import { ArrowUpRight } from 'lucide-react'
import { type Metadata } from 'next'
import { type ReactNode } from 'react'
import { isAddress } from 'viem'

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

import { RefreshButton } from '../../components/RefreshButton'
import { StateNotice } from '../../components/StateNotice'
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
  const runtime = webRuntime()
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
        <ActivityData
          sdk={runtime.sdk}
          isLocal={Boolean(runtime.localRpcUrl)}
          agent={agent}
        />
      )}
    </>
  )
}

async function ActivityData({
  sdk,
  isLocal,
  agent,
}: {
  sdk: Vane
  isLocal: boolean
  agent: string | undefined
}) {
  const [transactions, decisions] = await Promise.all([
    readMarketActivity(sdk.client, {
      source: isLocal ? 'rpc' : 'mirror',
      limit: 15,
    }).catch(() => undefined),
    lookupDecisions(sdk, agent, isLocal),
  ])

  return (
    <>
      <section>
        <div className="sectionHeading">
          <h2>Market transactions</h2>
          <span>{isLocal ? 'Local chain' : 'Past 7 days'}</span>
        </div>
        <Transactions
          entries={transactions}
          links={isLocal ? undefined : sdk.links}
        />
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
        {'message' in decisions ? (
          <StateNotice>{decisions.message}</StateNotice>
        ) : (
          <div className="panel">
            <div className="panelHeading">
              <h3>{decisions.uaid}</h3>
              <a
                className="textLink activityLink"
                href={sdk.links.topic(decisions.topicId)}
                target="_blank"
                rel="noreferrer"
              >
                View topic <ArrowUpRight size={15} aria-hidden />
              </a>
            </div>
            <ol className="hcsList">
              {decisions.entries.map(({ sequence, timestamp, message }) => (
                <li key={sequence.toString()}>
                  <strong>
                    {message.kind === 'profile'
                      ? `Profile · ${message.role}`
                      : message.summary}
                  </strong>
                  <div className="muted">
                    {message.kind} · {dateTime(timestamp)}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>
    </>
  )
}

async function lookupDecisions(
  sdk: Vane,
  agent: string | undefined,
  isLocal: boolean,
) {
  if (isLocal)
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
    const topicId = await readDecisionTopic(sdk.mirror, { agent })
    if (!topicId)
      return { message: 'This agent has not published a decision topic.' }
    if (!(await verifyDecisionTopic(sdk.mirror, { agent, topicId })))
      return {
        message:
          'The topic submit key could not be verified against the agent account.',
      }
    const profile = await readDecisionProfile(sdk.mirror, { topicId })
    if (profile.status === 'settingUp')
      return {
        message:
          'The agent is setting up its topic. The profile will appear after Mirror Node indexing.',
      }
    const entries: DecisionTrailEntry[] = []
    for await (const entry of readDecisionTrail(sdk.mirror, { topicId })) {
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
    <div className="tablePanel">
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
                    entry.kind === 'purchase' ? 'pill pillLive' : 'pill'
                  }
                >
                  {entry.kind === 'purchase'
                    ? 'Cover purchased'
                    : 'Cover settled'}
                </span>
              </td>
              <td className="primaryCell">#{entry.positionId.toString()}</td>
              <td>
                {usdc(
                  entry.kind === 'purchase'
                    ? entry.premiumUsdc
                    : entry.payoutUsdc,
                )}{' '}
                USDC {entry.kind === 'purchase' ? 'premium' : 'payout'}
              </td>
              <td>{entry.timestamp ? dateTime(entry.timestamp) : '—'}</td>
              <td>
                {links ? (
                  <a
                    className="textLink activityLink mono"
                    href={links.tx(entry.tx)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(entry.tx)} <ArrowUpRight size={13} aria-hidden />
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
    </div>
  )
}
