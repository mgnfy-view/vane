'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { defineChain } from 'viem'
import { createConfig, http, injected, WagmiProvider } from 'wagmi'

import { type Network, networks } from '@vane/sdk'

/** Bind injected wallets to the chain selected by the web server. */
export function WalletProvider({
  children,
  network,
  localRpcUrl,
}: {
  readonly children: ReactNode
  readonly network: Network | undefined
  readonly localRpcUrl: string | undefined
}): ReactNode {
  const [queryClient] = useState(() => new QueryClient())
  const [config] = useState(() => {
    const chain =
      network === 'local' && localRpcUrl
        ? defineChain({
            ...networks.local.chain,
            rpcUrls: { default: { http: [localRpcUrl] } },
          })
        : networks.testnet.chain
    return createConfig({
      chains: [chain],
      connectors: [injected()],
      transports: { [chain.id]: http() },
      ssr: true,
    })
  })

  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  )
}
