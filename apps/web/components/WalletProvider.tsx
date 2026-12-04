'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { createConfig, http, injected, WagmiProvider } from 'wagmi'

import { hederaTestnet } from '@vane/sdk'

const config = createConfig({
  chains: [hederaTestnet],
  connectors: [injected()],
  transports: { [hederaTestnet.id]: http() },
  ssr: true,
})

/** Make injected wallet connection available to the app. */
export function WalletProvider({
  children,
}: {
  readonly children: ReactNode
}): ReactNode {
  const [queryClient] = useState(() => new QueryClient())
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  )
}
