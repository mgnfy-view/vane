import { type ReactNode } from 'react'
import { isHash } from 'viem'

import { buyerDecisionData, sellerDecisionData, type Vane } from '@vane/sdk'

import { type AgentDecision } from '../lib/agentDecisions'
import { dateTime, short, usdc } from '../lib/format'
import { StateNotice } from './StateNotice'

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
}: {
  entries: readonly AgentDecision[]
  links: Vane['links'] | undefined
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
          {entries.map((entry) => (
            <DecisionCard
              key={`${entry.topicId}:${entry.sequence}`}
              entry={entry}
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
  links,
}: {
  entry: AgentDecision
  links: Vane['links'] | undefined
}) {
  const { agent, source, message, timestamp, topicId } = entry
  const buyer =
    message.role === 'buyer'
      ? buyerDecisionData.safeParse(message.data)
      : undefined
  const seller =
    message.role === 'underwriter'
      ? sellerDecisionData.safeParse(message.data)
      : undefined
  const onHedera = source === 'HCS' && links

  return (
    <li className="panel decisionCard">
      <div className="decisionHeading">
        <h3>{decisionLabels[message.kind]}</h3>
        <span className="pill">{source}</span>
      </div>
      <p className="small muted">
        {message.role === 'underwriter' ? 'Seller' : 'Buyer'} ·{' '}
        <span title={`${agent} · ${message.uaid}`}>
          {agent.startsWith('0x') ? short(agent) : agent}
        </span>{' '}
        · Epoch {message.epoch.toString()} · <time>{dateTime(timestamp)}</time>
      </p>
      {buyer?.success && (
        <div className="decisionDetails">
          <Forecast rows={buyer.data.f} />
          <dl className="decisionFigures">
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
          {buyer.data.r && buyer.data.r.length > 0 && (
            <p className="small">
              <strong>Rejected</strong>
              {' · '}
              {buyer.data.r
                .map(
                  ([kind, net, limit]) =>
                    `${candidateLabels[kind]}: ${limit && limitLabels[limit] ? limitLabels[limit] : `EV ${signedUsdc(net)} USDC`}`,
                )
                .join(' · ')}
            </p>
          )}
        </div>
      )}
      {seller?.success && (
        <div className="decisionDetails">
          <Forecast rows={seller.data.f} />
          <p className="small">
            <strong>λ</strong>{' '}
            {(Number(seller.data.l) / 10_000).toLocaleString('en-US', {
              maximumFractionDigits: 4,
            })}
          </p>
          <ul className="quoteDetails">
            {seller.data.q.map(([strike, ceiling, premium]) => (
              <li key={`${strike}:${ceiling}`}>
                <strong>
                  {usdc(BigInt(strike))} to {usdc(BigInt(ceiling))} USDC
                </strong>
                <span>{usdc(BigInt(premium))} USDC premium per unit</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="decisionSummary">{message.summary}</p>
      {onHedera && (
        <div className="decisionLinks">
          <a
            className="textLink"
            href={onHedera.topic(topicId)}
            target="_blank"
            rel="noreferrer"
          >
            View topic ↗
          </a>
          {message.tx && isHash(message.tx) && (
            <a
              className="textLink"
              href={onHedera.tx(message.tx)}
              target="_blank"
              rel="noreferrer"
            >
              View transaction ↗
            </a>
          )}
        </div>
      )}
    </li>
  )
}

function Forecast({ rows }: { rows: readonly [string, number][] }) {
  return (
    <div>
      <h4>Forecast average price</h4>
      <ul className="forecastList">
        {rows.map(([price, bps], index) => (
          <li key={`${price}:${index}`}>
            <span className="figure">{usdc(BigInt(price))} USDC</span>
            <meter
              min={0}
              max={10_000}
              value={bps}
              aria-label={`Probability at ${usdc(BigInt(price))} USDC`}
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
