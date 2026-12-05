'use client'

import { type ReactNode, useEffect, useState } from 'react'
import { type Hash, isAddressEqual, isHash } from 'viem'
import { useConnection, useWalletClient } from 'wagmi'
import { z } from 'zod'

import { type Deployment, VaneError } from '@vane/sdk'

import { type ApprovalReview } from '../lib/approvalSchema'
import { dateTime, short } from '../lib/format'
import { submitApproval } from '../lib/submitApproval'
import { StateNotice } from './StateNotice'

import { Icon } from './Icon'

type Submission = {
  readonly hash: Hash
  readonly status: 'confirmed' | 'submitted'
}

const progressSchema = z.array(
  z
    .strictObject({
      hash: z.custom<Hash>(
        (value) => typeof value === 'string' && isHash(value),
      ),
      status: z.enum(['confirmed', 'submitted']),
    })
    .nullable(),
)

/** Review and sign the ordered actions in a verified MCP approval. */
export function ApprovalPanel({
  approval,
  approvalId,
  deployment,
  localRpcUrl,
  explorer,
}: {
  readonly approval: ApprovalReview
  readonly approvalId: string
  readonly deployment: Deployment
  readonly localRpcUrl: string | undefined
  readonly explorer: string | undefined
}): ReactNode {
  const { address } = useConnection()
  const { data: walletClient } = useWalletClient()
  const [progress, setProgress] = useState<(Submission | null)[]>([])
  useEffect(() => setProgress(readProgress(approvalId)), [approvalId])
  const [status, setStatus] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const isOwner = address && isAddressEqual(address, approval.signer)
  const completed = progress.filter(
    (entry) => entry?.status === 'confirmed',
  ).length
  const next = approval.summaries.findIndex(
    (_, index) => progress[index]?.status !== 'confirmed',
  )
  const previous = progress[next]

  function save(entry: Submission | null) {
    setProgress((current) => {
      const updated = [...current]
      updated[next] = entry
      try {
        sessionStorage.setItem(
          `vane-approval:${approvalId}`,
          JSON.stringify(updated),
        )
      } catch {}
      return updated
    })
  }

  async function approve() {
    if (!walletClient || !isOwner || next < 0 || isSubmitting) return
    setStatus('')
    setIsSubmitting(true)

    try {
      const hash = await submitApproval({
        walletClient,
        deployment,
        approvalId,
        index: next,
        ...(previous ? { pendingHash: previous.hash } : {}),
        onSubmitted: (hash) => save({ hash, status: 'submitted' }),
      })
      save({ hash, status: 'confirmed' })
    } catch (error) {
      if (error instanceof VaneError && error.code === 'transactionReverted')
        save(null)
      setStatus(
        error instanceof Error
          ? error.message
          : 'The transaction was not confirmed.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section className="panel approvalPanel">
      <div className="panelHeading">
        <h2>{approval.label}</h2>
        <span className="pill unsettled">
          <Icon name="verified" />
          Verified link
        </span>
      </div>
      <div className="approvalMeta">
        <div>
          <span className="label">Required signer</span>
          <strong className="mono" title={approval.signer}>
            {short(approval.signer)}
          </strong>
        </div>
        <div>
          <span className="label">Expires</span>
          <strong className="figure">{dateTime(approval.deadlineSec)}</strong>
        </div>
      </div>
      <ol className="approvalSteps">
        {approval.summaries.map((summary, index) => (
          <li key={`${index}-${summary}`}>
            <b className="stepNumber" aria-hidden>
              {String(index + 1).padStart(2, '0')}
            </b>
            <span>{summary}</span>
          </li>
        ))}
      </ol>
      {localRpcUrl && (
        <p className="signHint">
          Wallet RPC for this local deployment <code>{localRpcUrl}</code>. Chain
          ID <span className="figure">{approval.chainId}</span>.
        </p>
      )}
      {!address ? (
        <p className="signHint">
          Connect the required signer using the wallet button above.
        </p>
      ) : !isOwner ? (
        <StateNotice warning>
          Switch accounts to the required owner address.
        </StateNotice>
      ) : null}
      {next < 0 ? (
        <span className="pill pillCover">All transactions confirmed</span>
      ) : (
        <div className="approvalActions">
          <button
            type="button"
            className="button buttonPrimary"
            disabled={!isOwner || !walletClient || isSubmitting}
            onClick={approve}
          >
            {isSubmitting
              ? 'Waiting for wallet or receipt…'
              : previous?.status === 'submitted'
                ? 'Check previous submission'
                : `Sign transaction ${next + 1} of ${approval.summaries.length}`}
          </button>
          <span className="muted">
            <span className="figure">
              {completed} of {approval.summaries.length}
            </span>{' '}
            confirmed
          </span>
        </div>
      )}
      {status && <StateNotice warning>{status}</StateNotice>}
      <ul className="approvalProgress">
        {progress.map(
          (entry, index) =>
            entry && (
              <li key={entry.hash}>
                <span>
                  Transaction <span className="figure">{index + 1}</span>{' '}
                  {entry.status}
                </span>
                {explorer ? (
                  <a
                    className="textLink activityLink mono"
                    href={`${explorer}/transaction/${entry.hash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(entry.hash)} <span aria-hidden>↗</span>
                  </a>
                ) : (
                  <code title={entry.hash}>{short(entry.hash)}</code>
                )}
              </li>
            ),
        )}
      </ul>
    </section>
  )
}

function readProgress(approvalId: string): (Submission | null)[] {
  if (typeof window === 'undefined') return []
  try {
    return progressSchema.parse(
      JSON.parse(sessionStorage.getItem(`vane-approval:${approvalId}`) ?? '[]'),
    )
  } catch {
    return []
  }
}
