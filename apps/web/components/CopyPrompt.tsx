'use client'

import { type ReactNode, useState } from 'react'

/** Copy exact offer terms to send to an MCP-connected buyer. */
export function CopyPrompt({ prompt }: { readonly prompt: string }): ReactNode {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

  return (
    <button
      type="button"
      className="button copyButton"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(prompt)
          setStatus('copied')
        } catch {
          setStatus('failed')
        }
      }}
    >
      {status === 'copied'
        ? 'Copied'
        : status === 'failed'
          ? 'Copy failed'
          : 'Copy offer'}
      <span className="srOnly" role="status">
        {status === 'copied'
          ? 'Offer copied for Vane MCP'
          : status === 'failed'
            ? 'Copy failed'
            : ''}
      </span>
    </button>
  )
}
