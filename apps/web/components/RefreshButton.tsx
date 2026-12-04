'use client'

import { RefreshCw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type ReactNode, useTransition } from 'react'

/** Refresh server-rendered on-chain data without leaving the current screen. */
export function RefreshButton(): ReactNode {
  const [isPending, startTransition] = useTransition()
  const router = useRouter()
  return (
    <button
      type="button"
      className="button iconButton"
      aria-label="Refresh live data"
      title="Refresh live data"
      disabled={isPending}
      onClick={() => startTransition(() => router.refresh())}
    >
      <RefreshCw
        size={16}
        className={isPending ? 'spinning' : undefined}
        aria-hidden
      />
    </button>
  )
}
