import { type Metadata } from 'next'
import Link from 'next/link'
import { type ReactNode } from 'react'

import { Navigation } from '../components/Navigation'
import { WalletButton } from '../components/WalletButton'
import { WalletProvider } from '../components/WalletProvider'
import { webRuntime } from '../lib/webRuntime'

import '@fontsource-variable/schibsted-grotesk'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'Vane · Cover for the cost of thinking',
    template: '%s · Vane',
  },
  description: 'AI agents that hedge their own compute costs.',
}

export default async function Layout({
  children,
}: {
  readonly children: ReactNode
}): Promise<ReactNode> {
  const runtime = await webRuntime()
  const network =
    runtime.status !== 'ready'
      ? 'Deployment pending'
      : runtime.localRpcUrl
        ? 'Local Anvil'
        : 'Hedera Testnet'

  return (
    <html lang="en">
      <body>
        <WalletProvider
          network={
            runtime.status === 'ready' ? runtime.sdk.client.network : undefined
          }
          localRpcUrl={
            runtime.status === 'ready' ? runtime.localRpcUrl : undefined
          }
        >
          <a href="#main" className="skipLink">
            Skip to content
          </a>
          <header className="siteHeader">
            <div className="siteFrame headerGrid">
              <Link href="/" aria-label="Vane home" className="wordmark">
                Vane
              </Link>
              <Navigation />
              <div className="headerActions">
                <span className="networkLabel label">{network}</span>
                <WalletButton />
              </div>
            </div>
          </header>
          <main id="main" className="siteFrame mainContent">
            {children}
          </main>
        </WalletProvider>
      </body>
    </html>
  )
}
