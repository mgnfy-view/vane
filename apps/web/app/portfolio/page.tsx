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

import { MarketNavigation } from '../../components/MarketNavigation'
import { RefreshButton } from '../../components/RefreshButton'
import { ScrollableTable } from '../../components/ScrollableTable'
import { StateNotice } from '../../components/StateNotice'
import { UseConnectedOwner } from '../../components/UseConnectedOwner'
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
      <MarketNavigation current="/portfolio" />
      <div className="pageHeading">
        <div>
          <h1>Portfolio</h1>
          <p>Wallet balances, cover positions and underwriting exposure.</p>
        </div>
        <RefreshButton />
      </div>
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
  const [wallet, vault] = await Promise.allSettled([
    sdk.read.wallet({ owner }),
    sdk.read.vault({ owner }),
  ])
  const walletValue = wallet.status === 'fulfilled' ? wallet.value : undefined
  const vaultValue = vault.status === 'fulfilled' ? vault.value : undefined
  const addresses = [walletValue?.wallet, vaultValue?.vault].filter(
    (address): address is Address =>
      Boolean(address && address !== zeroAddress),
  )
  const positions = await positionsFor(
    sdk,
    addresses,
    walletValue?.wallet,
  ).catch(() => undefined)

  return (
    <>
      <div className="panelGrid">
        <WalletCard wallet={walletValue} />
        <VaultCard vault={vaultValue} />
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
                        className={position.settled ? 'pill' : 'pill pillCover'}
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

function WalletCard({ wallet }: { wallet: ReadWalletReturnType | undefined }) {
  return (
    <section className="panel">
      <div className="panelHeading">
        <h2>Policy wallet</h2>
        {wallet?.wallet && wallet.wallet !== zeroAddress && (
          <span className="mono" title={wallet.wallet}>
            {short(wallet.wallet)}
          </span>
        )}
      </div>
      {!wallet ? (
        <p>Wallet data is unavailable.</p>
      ) : wallet.wallet === zeroAddress ? (
        <p>This owner has no policy wallet.</p>
      ) : (
        <>
          <dl className="metrics">
            <Metric label="Balance" value={`${usdc(wallet.balance)} USDC`} />
            <Metric
              label="Premium used / budget"
              value={`${usdc(wallet.premium)} / ${usdc(wallet.limits.epochPremiumBudget)} USDC`}
            />
            <Metric
              label="Agent used / allowance"
              value={`${usdc(wallet.agentPremium)} / ${usdc(wallet.limits.agentAllowance)} USDC`}
            />
            <Metric
              label="Max premium rate"
              value={`${units.bpsToPercent(wallet.limits.maxPremiumRateBps)}%`}
            />
            <Metric
              label="Default cap per model"
              value={`${wallet.limits.defaultCoverUnits} units per epoch`}
            />
            <Metric label="Agent expiry" value={dateTime(wallet.agentExpiry)} />
          </dl>
          {wallet.feeds.length > 0 && (
            <details className="section">
              <summary>Model caps and usage</summary>
              <ul className="historyList">
                {wallet.feeds.map((feed) => (
                  <li key={feed.feed}>
                    <span title={feed.feed} className="mono">
                      {short(feed.feed)}
                    </span>
                    <strong className="figure">
                      {feed.usedThisEpoch.toString()} / {feed.cap.toString()}{' '}
                      units{feed.explicit ? ' · override' : ''}
                    </strong>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}

function VaultCard({ vault }: { vault: ReadVaultReturnType | undefined }) {
  return (
    <section className="panel">
      <div className="panelHeading">
        <h2>Underwriting vault</h2>
        {vault?.vault && vault.vault !== zeroAddress && (
          <span
            className={vault.salesPaused ? 'pill pillWarn' : 'pill pillSale'}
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
          <dl className="metrics">
            <Metric label="Vault" value={short(vault.vault)} />
            <Metric
              label="Available capital"
              value={`${usdc(vault.availableCapital)} USDC`}
            />
            <Metric
              label="Total locked"
              value={`${usdc(vault.totalLocked)} USDC`}
            />
            <Metric
              label="Pricer expiry"
              value={dateTime(vault.pricerExpiry)}
            />
          </dl>
          {vault.feeds.length > 0 && (
            <details className="section">
              <summary>Risk limits by model</summary>
              <ul className="historyList">
                {vault.feeds.map((feed) => (
                  <li key={feed.feed}>
                    <span title={feed.feed} className="mono">
                      {short(feed.feed)}
                    </span>
                    <strong className="figure">
                      {usdc(feed.locked)} / {usdc(feed.limits.maxExposure)} USDC
                      · {units.bpsToPercent(feed.limits.minPremiumRateBps)}%
                      floor
                    </strong>
                  </li>
                ))}
              </ul>
            </details>
          )}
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
