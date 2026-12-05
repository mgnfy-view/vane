'use client'

import { type ReactNode, useState } from 'react'

import { Icon } from './Icon'

/** Copy connection details or a prompt. */
export function CopyPrompt({
  prompt,
  label,
}: {
  readonly prompt: string
  readonly label: string
}): ReactNode {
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
      <Icon
        name={
          status === 'copied'
            ? 'verified'
            : status === 'failed'
              ? 'warning'
              : 'copy'
        }
      />
      {status === 'copied'
        ? 'Copied'
        : status === 'failed'
          ? 'Copy failed'
          : label}
      <span className="srOnly" role="status">
        {status === 'copied'
          ? 'Copied to clipboard'
          : status === 'failed'
            ? 'Copy failed'
            : ''}
      </span>
    </button>
  )
}
