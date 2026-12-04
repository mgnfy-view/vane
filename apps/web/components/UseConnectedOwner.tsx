'use client'

import { useRouter } from 'next/navigation'
import { type ReactNode } from 'react'
import { useConnection } from 'wagmi'

/** Open the portfolio for the connected account. */
export function UseConnectedOwner(): ReactNode {
  const { address } = useConnection()
  const router = useRouter()
  if (!address) return null
  return (
    <button
      type="button"
      className="button"
      onClick={() => router.push(`/portfolio?owner=${address}`)}
    >
      Use connected wallet
    </button>
  )
}
