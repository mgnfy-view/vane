'use client'

import { useRouter } from 'next/navigation'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { getAddress, isAddress, zeroAddress } from 'viem'
import { useConnection } from 'wagmi'
import { z } from 'zod'

import { units, vaneLocal } from '@vane/sdk'

import { price } from '../lib/format'

// ==================== Types ====================

type Boundary = 'sale' | 'cover' | 'coverEnd'

type LocalAction =
  | {
      action: 'airdrop'
      asset: 'eth' | 'usdc'
      address: string
      amount: string
    }
  | { action: 'advance'; seconds: string }
  | { action: 'advance'; phase: Boundary }
  | { action: 'price'; feed: string; price: string }

type Snapshot = z.infer<typeof snapshotSchema>
type Feed = Snapshot['feeds'][number]
type ReadResult =
  | { revision: number; snapshot: Snapshot; error?: never }
  | { revision: number; snapshot?: never; error: string }
type ActionFeedback = { message: string; isError: boolean }

// ==================== Constants ====================

const secondsSchema = z.string().regex(/^\d+$/)
const snapshotSchema = z.object({
  timestamp: secondsSchema,
  epoch: z.string(),
  phase: z.string(),
  boundaries: z.object({
    sale: secondsSchema,
    cover: secondsSchema,
    coverEnd: secondsSchema,
  }),
  feeds: z.array(
    z.object({
      address: z.string(),
      provider: z.string(),
      modelId: z.string(),
      price: z.string(),
    }),
  ),
  account: z
    .object({ address: z.string(), eth: z.string(), usdc: z.string() })
    .optional(),
})
const successSchema = z.object({ message: z.string() })
const failureSchema = z.object({ error: z.string() })
const decimalPattern = '[0-9]+([.][0-9]+)?'
const advancePattern = '[1-9][0-9]{0,12}'
const boundaries = [
  { value: 'sale', label: 'Sale starts' },
  { value: 'cover', label: 'Cover starts' },
  { value: 'coverEnd', label: 'Cover ends' },
] as const
const chainClock = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'UTC',
  timeZoneName: 'short',
})

// ==================== Component ====================

/** Exercise the local runner's faucet, clock and price controls. */
export function LocalDevTools(): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null)
  const router = useRouter()
  const { address: walletAddress } = useConnection()
  const [isOpen, setIsOpen] = useState(false)
  const [recipientInput, setRecipientInput] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [readResult, setReadResult] = useState<ReadResult>()
  const [feedback, setFeedback] = useState<ActionFeedback>()
  const [isApplying, setIsApplying] = useState(false)

  const recipient = recipientInput ?? walletAddress ?? ''
  const trimmedRecipient = recipient.trim()
  const accountAddress =
    isAddress(trimmedRecipient) && trimmedRecipient !== zeroAddress
      ? getAddress(trimmedRecipient)
      : undefined
  const snapshot = readResult?.snapshot
  const isReading = readResult?.revision !== revision
  const isDisabled = isApplying || isReading
  const account = snapshot?.account
  const balance =
    account?.address.toLowerCase() === accountAddress?.toLowerCase()
      ? account
      : undefined

  useEffect(() => {
    if (!isOpen) return

    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15_000),
    ])
    const query = accountAddress ? `?address=${accountAddress}` : ''

    async function loadSnapshot() {
      try {
        const data = await requestLocalDev(query, { signal })
        signal.throwIfAborted()
        setReadResult({ revision, snapshot: snapshotSchema.parse(data) })
      } catch (error) {
        if (!controller.signal.aborted)
          setReadResult({
            revision,
            error: errorMessage(
              error,
              'Chain state is unavailable. Check the local runner and refresh.',
            ),
          })
      }
    }

    void loadSnapshot()
    return () => controller.abort()
  }, [accountAddress, isOpen, revision])

  function refresh() {
    setRevision((current) => current + 1)
  }

  async function apply(action: LocalAction) {
    setIsApplying(true)
    setFeedback(undefined)
    try {
      const data = await requestLocalDev('', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
        signal: AbortSignal.timeout(45_000),
      })
      setFeedback({
        message: successSchema.parse(data).message,
        isError: false,
      })
      refresh()
      router.refresh()
    } catch (error) {
      setFeedback({
        message: errorMessage(
          error,
          'The request could not be confirmed. Refresh chain state before retrying.',
        ),
        isError: true,
      })
    } finally {
      setIsApplying(false)
    }
  }

  return (
    <>
      <button
        className="button"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal()
          setIsOpen(true)
          refresh()
        }}
      >
        Dev tools
      </button>
      <dialog
        ref={dialog}
        className="panel localDevDialog"
        aria-labelledby="localDevTitle"
        onClose={() => setIsOpen(false)}
      >
        <div className="panelHeading">
          <h2 id="localDevTitle">Local dev tools</h2>
          <button
            className="button"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <div className="localDevState">
          {snapshot && (
            <p>
              <span className="label">Chain time </span>
              <span className="figure">
                {formatChainTime(snapshot.timestamp)}
              </span>
              {` · ${snapshot.phase} · Epoch ${snapshot.epoch}`}
            </p>
          )}
          <button
            className="button"
            type="button"
            onClick={refresh}
            disabled={isDisabled}
          >
            {isReading ? 'Refreshing…' : 'Refresh state'}
          </button>
        </div>
        {readResult?.error && !isReading && (
          <p className="warning" role="alert">
            {readResult.error}
          </p>
        )}
        {snapshot && (
          <div className="localDevSections">
            <ClockControls
              snapshot={snapshot}
              isDisabled={isDisabled}
              apply={apply}
            />
            <section aria-labelledby="localDevAirdrop">
              <h3 id="localDevAirdrop">Airdrop</h3>
              <form
                onSubmit={async (event) => {
                  event.preventDefault()
                  if (!accountAddress) return

                  const data = new FormData(event.currentTarget)
                  const asset = data.get('asset') === 'usdc' ? 'usdc' : 'eth'
                  await apply({
                    action: 'airdrop',
                    address: accountAddress,
                    asset,
                    amount: String(data.get('amount')),
                  })
                }}
              >
                <div className="field">
                  <label htmlFor="localDevRecipient">Recipient address</label>
                  <input
                    id="localDevRecipient"
                    className="figure small"
                    value={recipient}
                    onChange={(event) => setRecipientInput(event.target.value)}
                    autoComplete="off"
                    placeholder="0x…"
                    spellCheck={false}
                    aria-invalid={trimmedRecipient !== '' && !accountAddress}
                    aria-describedby="localDevBalance"
                    required
                  />
                </div>
                <p id="localDevBalance" className="small muted">
                  {balance
                    ? `Balance ${balance.eth} ${vaneLocal.nativeCurrency.symbol} · ${balance.usdc} USDC`
                    : accountAddress
                      ? 'Reading recipient balance…'
                      : trimmedRecipient
                        ? 'Enter a valid EVM address.'
                        : 'Connect a wallet or enter a recipient address.'}
                </p>
                <div className="localDevFormRow">
                  <div className="field">
                    <label htmlFor="localDevAsset">Asset</label>
                    <select id="localDevAsset" name="asset">
                      <option value="eth">
                        {vaneLocal.nativeCurrency.symbol} (gas)
                      </option>
                      <option value="usdc">USDC</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="localDevAmount">Amount</label>
                    <input
                      id="localDevAmount"
                      name="amount"
                      inputMode="decimal"
                      pattern={decimalPattern}
                      placeholder="0.00"
                      required
                    />
                  </div>
                </div>
                <button
                  className="button buttonPrimary"
                  type="submit"
                  disabled={isDisabled || !accountAddress}
                >
                  Airdrop funds
                </button>
              </form>
            </section>
            <PriceControls
              feeds={snapshot.feeds}
              isDisabled={isDisabled}
              apply={apply}
            />
          </div>
        )}
        <p className="localDevFeedback" role="status">
          <span className={feedback?.isError ? 'warning' : undefined}>
            {isApplying ? 'Applying change…' : feedback?.message}
          </span>
        </p>
      </dialog>
    </>
  )
}

// ==================== Internal helpers ====================

function ClockControls({
  snapshot,
  isDisabled,
  apply,
}: {
  snapshot: Snapshot
  isDisabled: boolean
  apply: (action: LocalAction) => Promise<void>
}) {
  return (
    <section className="localDevClock" aria-labelledby="localDevClockTitle">
      <h3 id="localDevClockTitle">Advance time</h3>
      <div className="localDevClockControls">
        <form
          className="localDevFormRow"
          onSubmit={async (event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            await apply({
              action: 'advance',
              seconds: String(data.get('seconds')),
            })
          }}
        >
          <div className="field">
            <label htmlFor="localDevSeconds">Seconds</label>
            <input
              id="localDevSeconds"
              name="seconds"
              inputMode="numeric"
              pattern={advancePattern}
              placeholder="3600"
              required
            />
          </div>
          <button className="button" type="submit" disabled={isDisabled}>
            Advance
          </button>
        </form>
        <fieldset className="localDevPhases">
          <legend className="label">Jump to next boundary</legend>
          {boundaries.map(({ value, label }) => (
            <button
              key={value}
              className="button"
              type="button"
              disabled={
                isDisabled ||
                BigInt(snapshot.boundaries[value]) <= BigInt(snapshot.timestamp)
              }
              title={formatChainTime(snapshot.boundaries[value])}
              onClick={async () => {
                await apply({ action: 'advance', phase: value })
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>
    </section>
  )
}

function PriceControls({
  feeds,
  isDisabled,
  apply,
}: {
  feeds: readonly Feed[]
  isDisabled: boolean
  apply: (action: LocalAction) => Promise<void>
}) {
  const [feedAddress, setFeedAddress] = useState<string>()
  const feed = feeds.find(({ address }) => address === feedAddress) ?? feeds[0]

  return (
    <section aria-labelledby="localDevPrice">
      <h3 id="localDevPrice">Publish a test price</h3>
      {feed ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            await apply({
              action: 'price',
              feed: feed.address,
              price: String(data.get('price')),
            })
          }}
        >
          <div className="field">
            <label htmlFor="localDevFeed">Feed</label>
            <select
              id="localDevFeed"
              value={feed.address}
              onChange={(event) => setFeedAddress(event.target.value)}
              aria-describedby="localDevCurrentPrice"
            >
              {feeds.map(({ address, provider, modelId }) => (
                <option key={address} value={address}>
                  {provider} · {modelId}
                </option>
              ))}
            </select>
          </div>
          <p id="localDevCurrentPrice" className="muted small">
            Current price{' '}
            <span className="figure">
              {price(units.parsePrice(feed.price))}
            </span>{' '}
            USDC per million tokens
          </p>
          <div className="field">
            <label htmlFor="localDevPriceValue">USDC per million tokens</label>
            <input
              id="localDevPriceValue"
              name="price"
              inputMode="decimal"
              pattern={decimalPattern}
              placeholder="2.50"
              required
            />
          </div>
          <button
            className="button buttonPrimary"
            type="submit"
            disabled={isDisabled}
          >
            Publish price
          </button>
        </form>
      ) : (
        <p className="muted">No feeds configured for this deployment.</p>
      )}
    </section>
  )
}

async function requestLocalDev(query: string, options: RequestInit) {
  const response = await fetch(`/api/local-dev${query}`, {
    ...options,
    cache: 'no-store',
  })
  const data: unknown = await response.json()
  if (!response.ok) throw failureSchema.parse(data).error

  return data
}

function formatChainTime(timestamp: string) {
  const epochMs = Number(timestamp) * 1000
  if (epochMs <= 8_640_000_000_000_000) return chainClock.format(epochMs)
}

function errorMessage(error: unknown, fallback: string) {
  return typeof error === 'string' ? error : fallback
}
