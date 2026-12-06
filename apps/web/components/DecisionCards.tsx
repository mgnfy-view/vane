import Link from 'next/link'
import { type ReactNode } from 'react'
import { isHash } from 'viem'

import { buyerDecisionData, sellerDecisionData, type Vane } from '@vane/sdk'

import { type AgentDecision } from '../lib/agentDecisions'
import { dateTime, price, short, usdc } from '../lib/format'
import { AgentIdentityLine } from './AgentIdentityLine'
import { ScrollableTable } from './ScrollableTable'
import { StateNotice } from './StateNotice'

const decisionLabels = {
  proposal: 'Owner proposal',
  pause: 'Pause sales',
  settle: 'Settle cover',
  review: 'Review',
  rejected: 'Declined',
  usage: 'Usage profile',
  guidance: 'Owner guidance',
  desk: 'Seller desk settings',
}

const candidateLabels = {
  single: 'Full cover',
  split: 'Split cover',
  smaller: 'Smaller cover',
  skip: 'Skip',
}
const limitLabels: Record<string, string> = {
  epochBudget: 'over budget',
  balance: 'insufficient balance',
  agentAllowance: 'over delegate allowance',
  premiumRate: 'above premium rate cap',
  feedCap: 'over the model cap',
  expectedUsage: 'above expected usage',
}

/** Render the same decision cards on Activity and Home. */
export function DecisionCards({
  entries,
  links,
  notice,
  home = false,
}: {
  entries: readonly AgentDecision[]
  links: Vane['links'] | undefined
  home?: boolean
  notice: string | undefined
}): ReactNode {
  return (
    <>
      {notice && <StateNotice>{notice}</StateNotice>}
      {entries.length === 0 && !notice && (
        <StateNotice>No decisions published yet.</StateNotice>
      )}
      {entries.length > 0 && (
        <ol className="decisionCards">
          {entries.map((entry, index) => (
            <DecisionCard
              key={`${entry.topicId}:${entry.sequence}`}
              entry={entry}
              home={home}
              detailed={index === 0}
              links={links}
            />
          ))}
        </ol>
      )}
    </>
  )
}

function DecisionCard({
  entry,
  detailed,
  home,
  links,
}: {
  entry: AgentDecision
  detailed: boolean
  home: boolean
  links: Vane['links'] | undefined
}) {
  const { agent, source, message, timestamp } = entry
  const buyer =
    message.role === 'buyer'
      ? buyerDecisionData.safeParse(message.data)
      : undefined
  const seller =
    message.role === 'underwriter'
      ? sellerDecisionData.safeParse(message.data)
      : undefined
  const onHedera = source === 'HCS' && links

  const units = buyer?.success ? buyer.data.c.u : message.data?.units
  const title = decisionTitle(message, units)

  return (
    <li className="panel decisionCard">
      <div className="decisionHeading">
        <h3>{title}</h3>
        <span className="pill">{source}</span>
      </div>
      <p className="small muted">
        <span title={`${agent} · ${message.uaid}`}>
          {agent.startsWith('0x') ? short(agent) : agent}
        </span>{' '}
        · Epoch {message.epoch.toString()} · <time>{dateTime(timestamp)}</time>
      </p>
      <AgentIdentityLine identity={entry} links={links} />
      {buyer?.success && (
        <Figures home={home} open={detailed}>
          <Forecast rows={buyer.data.f} />
          <dl className="decisionFigures">
            <div>
              <dt>Premium</dt>
              <dd>{usdc(BigInt(buyer.data.c.p))} USDC</dd>
            </div>
            <div>
              <dt>{candidateLabels[buyer.data.c.k]} expected net</dt>
              <dd>{signedUsdc(buyer.data.c.e)} USDC</dd>
            </div>
            <div>
              <dt>
                Worst bill with {buyer.data.c.k === 'skip' ? 'skip' : 'cover'}
              </dt>
              <dd>{usdc(BigInt(buyer.data.c.w))} USDC</dd>
            </div>
            <div>
              <dt>Worst bill without new cover</dt>
              <dd>{usdc(BigInt(buyer.data.c.s))} USDC</dd>
            </div>
          </dl>
          <ScrollableTable label="Buyer options">
            <table>
              <thead>
                <tr>
                  <th>Option</th>
                  <th>Expected net</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                <tr className="chosenRow">
                  <td>{candidateLabels[buyer.data.c.k]}</td>
                  <td>{signedUsdc(buyer.data.c.e)} USDC</td>
                  <td>Chosen</td>
                </tr>
                {buyer.data.r?.map(([kind, net, reason]) => (
                  <tr key={kind}>
                    <td>{candidateLabels[kind]}</td>
                    <td>{signedUsdc(net)} USDC</td>
                    <td>
                      Rejected
                      {reason ? ' · ' + (limitLabels[reason] ?? reason) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTable>
        </Figures>
      )}
      {seller?.success && (
        <Figures home={home} open={detailed}>
          <Forecast rows={seller.data.f} />
          <p className="small">
            <strong>Risk loading</strong>{' '}
            {(Number(seller.data.l) / 10_000).toLocaleString('en-US', {
              maximumFractionDigits: 4,
            })}
          </p>
          <h4>Strike · Ceiling · Premium</h4>
          <ul
            className="quoteDetails figure"
            aria-label="Quotes in USDC per unit"
          >
            {seller.data.q.map(([strike, ceiling, premium]) => (
              <li key={`${strike}:${ceiling}:${premium}`}>
                {price(BigInt(strike))} · {price(BigInt(ceiling))} ·{' '}
                {usdc(BigInt(premium))} USDC
              </li>
            ))}
          </ul>
        </Figures>
      )}
      <p className="decisionSummary">{rationaleLinks(message.summary)}</p>
      {home && (
        <Link className="textLink" href="/activity">
          Read the full decision →
        </Link>
      )}
      {onHedera && message.tx && isHash(message.tx) && (
        <div className="decisionLinks">
          <a
            className="textLink"
            href={onHedera.tx(message.tx)}
            target="_blank"
            rel="noreferrer"
          >
            View transaction ↗
          </a>
        </div>
      )}
    </li>
  )
}

function decisionTitle(message: AgentDecision['message'], units: unknown) {
  const model =
    typeof message.data?.modelId === 'string' ? message.data.modelId : undefined
  switch (message.kind) {
    case 'buy': {
      if (typeof units !== 'string' || !/^\d+$/.test(units))
        return model ? `Bought cover for ${model}` : 'Bought cover'
      const count = BigInt(units)
      return `Bought ${count.toLocaleString('en-US')} ${count === 1n ? 'unit' : 'units'}${model ? ` of ${model}` : ''}`
    }
    case 'skip':
      return `Skipped ${model ?? 'cover'}`
    case 'reprice':
      return `Quoted ${model ?? 'cover'}`
    default:
      return decisionLabels[message.kind]
  }
}

function Figures({
  home,
  open,
  children,
}: {
  home: boolean
  open: boolean
  children: ReactNode
}) {
  if (home) return <div className="decisionDetails">{children}</div>
  return (
    <details open={open} className="decisionDetails">
      <summary>Decision figures</summary>
      {children}
    </details>
  )
}

function rationaleLinks(summary: string) {
  const parts: ReactNode[] = []
  let cursor = 0
  for (const match of summary.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    let url = match[0].replace(/[.,;:!?\]}]+$/, '')
    while (url.endsWith(')') && url.split(')').length > url.split('(').length)
      url = url.slice(0, -1)
    if (!URL.canParse(url)) continue
    parts.push(
      summary.slice(cursor, match.index),
      <a key={match.index} href={url} target="_blank" rel="noreferrer">
        Source ↗
      </a>,
    )
    cursor = match.index + url.length
  }
  parts.push(summary.slice(cursor))
  return parts
}

function Forecast({ rows }: { rows: readonly [string, number][] }) {
  return (
    <div>
      <h4>Forecast average price</h4>
      <ul className="forecastList">
        {rows.map(([priceUsdc, bps], index) => (
          <li key={`${priceUsdc}:${index}`}>
            <span className="figure">{price(BigInt(priceUsdc))} USDC</span>
            <meter
              min={0}
              max={10_000}
              value={bps}
              aria-label={`Probability at ${price(BigInt(priceUsdc))} USDC`}
            />
            <span className="figure">{bps / 100}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function signedUsdc(value: string) {
  const amount = BigInt(value)
  return amount < 0n
    ? `−${usdc(-amount)}`
    : amount > 0n
      ? `+${usdc(amount)}`
      : usdc(0n)
}
