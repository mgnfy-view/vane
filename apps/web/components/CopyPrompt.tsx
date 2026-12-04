'use client'

import { Check, Copy } from 'lucide-react'
import { type ReactNode, useState } from 'react'

/** Copy exact offer terms to send to an MCP-connected buyer. */
export function CopyPrompt({ prompt }: { readonly prompt: string }): ReactNode {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  return (
    <button
      className="button iconButton copyButton"
      aria-label="Copy offer for MCP"
      title={
        status === 'copied'
          ? 'Copied'
          : status === 'failed'
            ? 'Copy failed'
            : 'Copy offer for MCP'
      }
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(prompt)
          setStatus('copied')
        } catch {
          setStatus('failed')
        }
      }}
    >
      {status === 'copied' ? (
        <Check size={16} aria-hidden />
      ) : (
        <Copy size={16} aria-hidden />
      )}
      <span className="srOnly" role="status">
        {status === 'failed'
          ? 'Copy failed'
          : status === 'copied'
            ? 'Copied'
            : ''}
      </span>
    </button>
  )
}
