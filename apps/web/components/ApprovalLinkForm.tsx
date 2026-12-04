'use client'

import { useRouter } from 'next/navigation'
import { type FormEvent, type ReactNode, useState } from 'react'

import { approvalLinkSchema } from '../lib/approvalSchema'
import { StateNotice } from './StateNotice'

/** Open a pasted MCP approval as a local review without navigating to a supplied origin. */
export function ApprovalLinkForm(): ReactNode {
  const router = useRouter()
  const [hasError, setHasError] = useState(false)

  function openLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const field = new FormData(event.currentTarget).get('approvalLink')
    if (typeof field !== 'string') return

    try {
      const url = new URL(field.trim(), window.location.origin)
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.pathname !== '/sign'
      )
        throw new Error('Invalid approval path')

      const parsed = approvalLinkSchema.parse({
        payload: url.searchParams.get('payload'),
        signature: url.searchParams.get('signature'),
      })
      const query = new URLSearchParams(parsed)
      setHasError(false)
      router.push(`/sign?${query}`)
    } catch {
      setHasError(true)
    }
  }

  return (
    <section className="panel approvalPanel">
      <h2>Open a request</h2>
      <p className="muted">
        Paste the link from Vane MCP to review the proposed transactions.
      </p>
      <form className="lookup approvalLookup" onSubmit={openLink}>
        <div className="field">
          <label htmlFor="approvalLink">Approval link</label>
          <input
            id="approvalLink"
            name="approvalLink"
            placeholder="Paste your approval link"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <button className="button buttonPrimary" type="submit">
          Review request <span aria-hidden>→</span>
        </button>
      </form>
      {hasError && (
        <StateNotice warning>Enter a valid Vane approval link.</StateNotice>
      )}
    </section>
  )
}
