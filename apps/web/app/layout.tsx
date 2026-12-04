import { type Metadata } from 'next'
import Link from 'next/link'
import { type ReactNode } from 'react'

import { Navigation } from '../components/Navigation'
import { WalletButton } from '../components/WalletButton'
import { WalletProvider } from '../components/WalletProvider'
import { webRuntime } from '../lib/webRuntime'

import './globals.css'

export const metadata: Metadata = {
  title: { default: 'Vane · Compute insurance', template: '%s · Vane' },
  description:
    'Explore compute cover, manage your Vane positions, and review agent approvals.',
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
          <div className="shell">
            <aside className="sidebar">
              <Link href="/" className="brand" aria-label="Vane market home">
                <span className="brandMark" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                <span>Vane</span>
              </Link>
              <Navigation />
              <div className="sidebarBottom">
                <span
                  className="networkDot"
                  data-active={runtime.status === 'ready'}
                  aria-hidden
                />
                {network}
              </div>
            </aside>
            <div className="workspace">
              <header className="topbar">
                <span className="topbarLabel">Compute insurance</span>
                <WalletButton />
              </header>
              <main className="mainContent">{children}</main>
            </div>
          </div>
        </WalletProvider>
      </body>
    </html>
  )
}
