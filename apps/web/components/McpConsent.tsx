'use client'

import { type ReactNode, useState } from 'react'
import { z } from 'zod'

import { mcpAuthClient, walletAuthClient } from '../lib/mcpAuthClient'

/** Select one requested MCP role and continue with Better Auth's signed consent. */
export function McpConsent({
  scopes,
  address,
}: {
  readonly address: string
  readonly scopes: readonly string[]
}): ReactNode {
  const canBuy = scopes.includes('vane:buyer')
  const canUnderwrite = scopes.includes('vane:underwriter')
  const [role, setRole] = useState(canBuy ? 'buyer' : 'underwriter')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  async function submit(accept: boolean) {
    setBusy(true)
    setProblem('')
    const scope = ['vane', `vane:${role}`, 'offline_access']
      .filter((value) => scopes.includes(value))
      .join(' ')
    try {
      const { data, error } = await mcpAuthClient.$fetch('/oauth2/consent', {
        method: 'POST',
        body: { accept, ...(accept ? { scope } : {}) },
      })
      if (error)
        throw new Error(
          'Could not complete authorization. Start a new MCP login.',
        )
      const { url } = z.object({ url: z.string().min(1) }).parse(data)
      window.location.assign(url)
    } catch (error) {
      setProblem(
        error instanceof Error
          ? error.message
          : 'Could not complete authorization.',
      )
      setBusy(false)
    }
  }

  async function changeWallet() {
    setBusy(true)
    setProblem('')
    try {
      const { error } = await walletAuthClient.signOut()
      if (error) throw new Error('Could not sign out.')
      window.location.assign(`/mcp/login${window.location.search}`)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not sign out.')
      setBusy(false)
    }
  }

  return (
    <section className="panel mcpWalletAuth">
      <p className="signedAccount">
        <b>✓ Signed in as</b> <span className="figure">{address}</span>
      </p>
      <fieldset disabled={busy}>
        <legend className="label">Choose a role</legend>
        {canBuy && (
          <label>
            <input
              type="radio"
              name="role"
              checked={role === 'buyer'}
              onChange={() => setRole('buyer')}
            />{' '}
            <span>
              <b>Buyer</b>
              <small>Insure your LLM bill.</small>
            </span>
          </label>
        )}
        {canUnderwrite && (
          <label>
            <input
              type="radio"
              name="role"
              checked={role === 'underwriter'}
              onChange={() => setRole('underwriter')}
            />{' '}
            <span>
              <b>Underwriter</b>
              <small>Sell insurance from your vault.</small>
            </span>
          </label>
        )}
      </fieldset>
      <div className="permissions">
        <div>
          <h3>Your agent can</h3>
          <ul>
            <li>Read offers and prices</li>
            <li>
              {role === 'buyer'
                ? 'Buy cover within your limits'
                : 'Quote cover within your risk limits'}
            </li>
            <li>Publish decisions to the trail</li>
          </ul>
        </div>
        <div>
          <h3>It can’t</h3>
          <ul>
            <li>Withdraw your funds</li>
            <li>Raise its own limits</li>
            <li>
              {role === 'buyer' ? 'Buy cover' : 'Set prices'} after its expiry
            </li>
          </ul>
        </div>
      </div>
      <div className="buttonRow">
        <button
          className="button buttonPrimary"
          type="button"
          disabled={
            busy || !scopes.includes('vane') || !(canBuy || canUnderwrite)
          }
          onClick={() => submit(true)}
        >
          Authorize agent
        </button>
        <button
          className="button"
          type="button"
          disabled={busy}
          onClick={() => submit(false)}
        >
          Decline
        </button>
        <button
          className="button"
          type="button"
          disabled={busy}
          onClick={changeWallet}
        >
          Use another wallet
        </button>
      </div>
      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
