'use client'

import { useRouter } from 'next/navigation'
import { type FormEvent, type ReactNode, useState } from 'react'

import { approvalIdSchema } from '../lib/approvalSchema'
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
      const input = field.trim()
      const url = new URL(
        approvalIdSchema.safeParse(input).success ? `/sign/${input}` : input,
        window.location.origin,
      )
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        !url.pathname.startsWith('/sign/')
      )
        throw new Error('Invalid approval path')
      const approvalId = approvalIdSchema.parse(
        url.pathname.slice('/sign/'.length),
      )
      setHasError(false)
      router.push(`/sign/${approvalId}`)
    } catch {
      setHasError(true)
    }
  }

  return (
    <section className="panel approvalPanel">
      <form className="lookup approvalLookup" onSubmit={openLink}>
        <div className="field">
          <label htmlFor="approvalLink">Approval link or ID</label>
          <input
            id="approvalLink"
            name="approvalLink"
            placeholder="Paste a Vane approval link or ID"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <button className="button buttonPrimary" type="submit">
          Open
        </button>
      </form>
      <p className="small muted">
        Your agent shares this link when a request is outside its limits.
      </p>
      {hasError && (
        <StateNotice warning>Enter a valid Vane approval link.</StateNotice>
      )}
    </section>
  )
}
