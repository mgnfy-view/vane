'use client'

import { useRouter } from 'next/navigation'
import { type ReactNode, useTransition } from 'react'

import { Icon } from './Icon'

/** Refresh server-rendered on-chain data without leaving the current screen. */
export function RefreshButton(): ReactNode {
  const [isPending, startTransition] = useTransition()
  const router = useRouter()
  return (
    <button
      type="button"
      className="button"
      disabled={isPending}
      onClick={() => startTransition(() => router.refresh())}
    >
      <Icon name="refresh" />
      {isPending ? 'Refreshing…' : 'Refresh'}
    </button>
  )
}
