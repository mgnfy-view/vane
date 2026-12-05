import Link from 'next/link'
import { type Metadata } from 'next'
import { type ReactNode } from 'react'
import { type Address, getAddress, isAddress, zeroAddress } from 'viem'

import {
  type ReadPositionReturnType,
  type ReadVaultReturnType,
  type ReadWalletReturnType,
  readPositions,
  units,
  type Vane,
} from '@vane/sdk'

import { PageBand } from '../../components/PageBand'
import { RefreshButton } from '../../components/RefreshButton'
import { ScrollableTable } from '../../components/ScrollableTable'
import { StateNotice } from '../../components/StateNotice'
import { UseConnectedOwner } from '../../components/UseConnectedOwner'
import { readAgentIdentity } from '../../lib/agentDecisions'
import { type DecisionIdentity } from '../../lib/decisionIdentity'
import { dateTime, short, usdc } from '../../lib/format'
import { webRuntime } from '../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Portfolio' }

type DisplayPosition = ReadPositionReturnType & {
  readonly id: bigint
  readonly coverEndSec?: bigint
}

export default async function Portfolio({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly owner?: string | string[] }>
}): Promise<ReactNode> {
  const runtime = await webRuntime()
  const raw = (await searchParams).owner
  const valid = typeof raw === 'string' ? isAddress(raw) : raw === undefined
  const owner =
    valid && typeof raw === 'string'
      ? getAddress(raw)
      : runtime.status === 'ready'
        ? runtime.owner
        : undefined

  return (
    <>
      <PageBand
        title="Portfolio"
        subtitle="Your policy wallet, cover positions and vault in one place."
      >
        {owner && (
          <span>
            Owner{' '}
            <b className="figure" title={owner}>
              {short(owner)}
            </b>
          </span>
        )}
        <RefreshButton />
      </PageBand>
      <form action="/portfolio" className="lookup">
        <div className="field">
          <label htmlFor="owner">Owner address</label>
          <input
            id="owner"
            name="owner"
            spellCheck={false}
            defaultValue={typeof raw === 'string' ? raw : owner}
            placeholder="0x…"
            required
          />
        </div>
        <button className="button buttonPrimary" type="submit">
          View portfolio
        </button>
        <UseConnectedOwner />
      </form>
      {!valid ? (
        <StateNotice>Enter a valid EVM owner address.</StateNotice>
      ) : runtime.status !== 'ready' ? (
        <StateNotice>{runtime.message}</StateNotice>
      ) : owner ? (
        <PortfolioData sdk={runtime.sdk} owner={owner} />
      ) : (
        <StateNotice>
          Enter an owner address or connect your wallet to view its Vane
          portfolio.
        </StateNotice>
      )}
    </>
  )
}

async function PortfolioData({ sdk, owner }: { sdk: Vane; owner: Address }) {
  const [wallet, vault, feeds] = await Promise.allSettled([
    sdk.read.wallet({ owner }),
    sdk.read.vault({ owner }),
    sdk.read.feeds(),
  ])
  const walletValue = wallet.status === 'fulfilled' ? wallet.value : undefined
  const vaultValue = vault.status === 'fulfilled' ? vault.value : undefined
  const models = new Map(
    feeds.status === 'fulfilled'
      ? feeds.value.map(({ feed, modelId }) => [feed.toLowerCase(), modelId])
      : [],
  )
  const addresses = [walletValue?.wallet, vaultValue?.vault].filter(
    (address): address is Address =>
      Boolean(address && address !== zeroAddress),
  )
  const lookup = (key: Address | undefined) =>
    key && key !== zeroAddress
      ? readAgentIdentity(sdk, key).then((result) => result.identity)
      : undefined
  const [positionsResult, agent, pricer] = await Promise.allSettled([
    positionsFor(sdk, addresses, walletValue?.wallet),
    lookup(walletValue?.agent),
    lookup(vaultValue?.pricer),
  ])
  const positions =
    positionsResult.status === 'fulfilled' ? positionsResult.value : undefined

  return (
    <>
      <div className="panelGrid">
        <WalletCard
          identity={agent}
          wallet={walletValue}
          models={models}
          links={sdk.links}
        />
        <VaultCard
          identity={pricer}
          vault={vaultValue}
          models={models}
          links={sdk.links}
        />
      </div>
      <section className="section">
        <div className="sectionHeading">
          <h2>Cover positions</h2>
          <span>Recent purchases and settled payouts</span>
        </div>
        {positions === undefined ? (
          <StateNotice>
            Position history is temporarily unavailable.
          </StateNotice>
        ) : positions.length === 0 ? (
          <StateNotice>No recent cover positions for this owner.</StateNotice>
        ) : (
          <ScrollableTable label="Recent cover positions">
            <table>
              <caption className="srOnly">Recent cover positions</caption>
              <thead>
                <tr>
                  <th>Position</th>
                  <th>Epoch</th>
                  <th>Units</th>
                  <th>Premium</th>
                  <th>Cover end</th>
                  <th>Payout</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((position) => (
                  <tr key={position.id.toString()}>
                    <td className="primaryCell figure">
                      #{position.id.toString()}
                    </td>
                    <td className="figure">{position.epoch.toString()}</td>
                    <td className="figure">{position.units.toString()}</td>
                    <td>
                      <span className="figure">{usdc(position.premium)}</span>{' '}
                      USDC
                    </td>
                    <td className="figure">
                      {position.coverEndSec
                        ? dateTime(position.coverEndSec)
                        : '—'}
                    </td>
                    <td>
                      {position.settled ? (
                        <>
                          <span className="figure payoutFigure">
                            {usdc(position.payout)}
                          </span>{' '}
                          USDC
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <span
                        className={
                          position.settled ? 'pill settled' : 'pill unsettled'
                        }
                      >
                        {position.settled ? 'Settled' : 'Unsettled'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTable>
        )}
      </section>
    </>
  )
}

async function positionsFor(
  sdk: Vane,
  addresses: readonly Address[],
  wallet: Address | undefined,
): Promise<readonly DisplayPosition[]> {
  if (addresses.length === 0) return []
  const pages = await Promise.all(
    addresses.map((address) =>
      readPositions(sdk.client, {
        address,
        by: address === wallet ? 'beneficiary' : 'vault',
        limit: 10,
      }),
    ),
  )
  const unique = new Map(
    pages.flat().map((position) => [position.id, position]),
  )
  return [...unique.values()]
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, 10)
}

type CardContext = {
  models: Map<string, string>
  links: Vane['links']
  identity: PromiseSettledResult<DecisionIdentity | undefined>
}

function PortfolioAgent({
  address,
  expiry,
  identity,
  links,
  agentRole,
}: Pick<CardContext, 'identity' | 'links'> & {
  address: Address
  expiry: bigint
  agentRole: 'buyer' | 'underwriter'
}) {
  const record = identity.status === 'fulfilled' ? identity.value : undefined
  const explorer = record?.source === 'HCS' && links
  return (
    <div>
      <dt>{agentRole === 'buyer' ? 'Agent' : 'Pricer'}</dt>
      <dd className="small muted">
        {address !== zeroAddress && (
          <>
            <span className="figure" title={address}>
              {short(address)}
            </span>
            {' · '}
          </>
        )}
        {identity.status === 'rejected' ? (
          'Identity temporarily unavailable'
        ) : !record?.topicId ? (
          <Link href="/connect">Identity not set up</Link>
        ) : (
          <>
            {record.agentId !== undefined &&
              record.role === agentRole &&
              (record.source === 'Local trail' || record.verified) && (
                <>
                  <span className="figure">Identity #{record.agentId}</span>
                  {' · '}
                </>
              )}
            {explorer ? (
              <a href={explorer.topic(record.topicId)}>Decision topic ↗</a>
            ) : (
              <span>Local trail</span>
            )}
            {record.source === 'HCS' && !record.verified && ' · Unverified'}
          </>
        )}
        {expiry > 0n && (
          <>
            {' '}
            · Expires <span className="figure">{dateTime(expiry)}</span>
          </>
        )}
      </dd>
    </div>
  )
}

function ContractAddress({
  address,
  links,
}: {
  address: Address
  links: Vane['links']
}) {
  return links ? (
    <a className="textLink mono" href={links.contract(address)} title={address}>
      {short(address)} ↗
    </a>
  ) : (
    <span className="mono" title={address}>
      {short(address)}
    </span>
  )
}

function LimitMeter({
  label,
  used,
  limit,
}: {
  label: string
  used: bigint
  limit: bigint
}) {
  return (
    <div className="limitMeter">
      <span>{label}</span>
      <meter
        aria-label={label}
        min={0}
        max={Number(limit) || 1}
        value={Number(used)}
      />
      <b className="figure">
        {usdc(used)} of {usdc(limit)} USDC
      </b>
    </div>
  )
}
function WalletCard({
  identity,
  wallet,
  models,
  links,
}: CardContext & { wallet: ReadWalletReturnType | undefined }) {
  return (
    <section className="panel portfolioCard">
      <div className="panelHeading">
        <h2>Policy wallet</h2>
        {wallet && wallet.wallet !== zeroAddress && (
          <ContractAddress address={wallet.wallet} links={links} />
        )}
      </div>
      {!wallet ? (
        <p>Wallet data is unavailable.</p>
      ) : wallet.wallet === zeroAddress ? (
        <p>This owner has no policy wallet.</p>
      ) : (
        <>
          <dl className="accountFigures">
            <Metric label="Balance" value={usdc(wallet.balance) + ' USDC'} />
            <PortfolioAgent
              identity={identity}
              links={links}
              address={wallet.agent}
              expiry={wallet.agentExpiry}
              agentRole="buyer"
            />
          </dl>
          <h3>Limits</h3>
          <p>You set these. The agent can’t change them.</p>
          <div className="limitGrid">
            <LimitMeter
              label="Premium budget"
              used={wallet.premium}
              limit={wallet.limits.epochPremiumBudget}
            />
            <LimitMeter
              label="Agent allowance"
              used={wallet.agentPremium}
              limit={wallet.limits.agentAllowance}
            />
            <div>
              Max premium rate
              <strong>
                {units.bpsToPercent(wallet.limits.maxPremiumRateBps)}% of payout
              </strong>
            </div>
            <div>
              Default model cap
              <strong>
                {wallet.limits.defaultCoverUnits.toString()} units
              </strong>
            </div>
          </div>
          <h3>Model caps</h3>
          <ScrollableTable label="Model caps">
            <table>
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Bought</th>
                  <th>Cap</th>
                </tr>
              </thead>
              <tbody>
                {wallet.feeds.map((row) => (
                  <tr key={row.feed}>
                    <td>
                      {models.get(row.feed.toLowerCase()) ??
                        'Model unavailable'}{' '}
                      {row.explicit && (
                        <span className="pill unsettled">Custom</span>
                      )}
                    </td>
                    <td>{row.usedThisEpoch.toString()}</td>
                    <td>{row.cap.toString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTable>
        </>
      )}
    </section>
  )
}
function VaultCard({
  identity,
  vault,
  models,
  links,
}: CardContext & { vault: ReadVaultReturnType | undefined }) {
  return (
    <section className="panel portfolioCard">
      <div className="panelHeading">
        <h2>Underwriting vault</h2>
        {vault && vault.vault !== zeroAddress && (
          <span
            className={
              vault.salesPaused ? 'pill pillWarn' : 'pill salesEnabled'
            }
          >
            {vault.salesPaused ? 'Sales paused' : 'Sales enabled'}
          </span>
        )}
      </div>
      {!vault ? (
        <p>Vault data is unavailable.</p>
      ) : vault.vault === zeroAddress ? (
        <p>This owner has no underwriting vault.</p>
      ) : (
        <>
          <ContractAddress address={vault.vault} links={links} />
          <dl className="accountFigures">
            <Metric
              label="Available capital"
              value={usdc(vault.availableCapital) + ' USDC'}
            />
            <PortfolioAgent
              identity={identity}
              links={links}
              address={vault.pricer}
              expiry={vault.pricerExpiry}
              agentRole="underwriter"
            />
          </dl>
          <LimitMeter
            label="Locked for payouts"
            used={vault.totalLocked}
            limit={vault.balance}
          />
          <h3>Risk limits by model</h3>
          <ScrollableTable label="Risk limits by model">
            <table>
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Locked / max exposure</th>
                  <th>Min premium</th>
                </tr>
              </thead>
              <tbody>
                {vault.feeds.map((row) => (
                  <tr key={row.feed}>
                    <td>
                      {models.get(row.feed.toLowerCase()) ??
                        'Model unavailable'}
                    </td>
                    <td>
                      {usdc(row.locked)} / {usdc(row.limits.maxExposure)}
                    </td>
                    <td>{units.bpsToPercent(row.limits.minPremiumRateBps)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTable>
        </>
      )}
    </section>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="figure">{value}</dd>
    </div>
  )
}
