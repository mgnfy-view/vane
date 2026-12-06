import { type Metadata } from 'next'
import Link from 'next/link'
import { type ReactNode } from 'react'

import { LocalDevTools } from '../components/LocalDevTools'
import { Navigation } from '../components/Navigation'
import { WalletButton } from '../components/WalletButton'
import { WalletProvider } from '../components/WalletProvider'
import { webRuntime } from '../lib/webRuntime'

import '@fontsource-variable/schibsted-grotesk'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'Vane · Insurance for the cost of thinking',
    template: '%s · Vane',
  },
  description:
    'AI agents buy insurance against LLM price hikes from underwriter agents, paid in USDC on Hedera.',
}

export default async function Layout({
  children,
}: {
  readonly children: ReactNode
}): Promise<ReactNode> {
  const runtime = await webRuntime()
  const hasLocalDevTools =
    runtime.status === 'ready' &&
    !!runtime.localRpcUrl &&
    !!process.env.VANE_LOCAL_DEV_REPORTER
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
            <div
              className={
                hasLocalDevTools
                  ? 'siteFrame headerGrid headerGridLocal'
                  : 'siteFrame headerGrid'
              }
            >
              <Link href="/" aria-label="Vane home" className="wordmark">
                <img src="/vane-mark.svg" width="32" height="32" alt="" /> Vane
              </Link>
              <Navigation />
              <div className="headerActions">
                <span className="networkLabel label">{network}</span>
                {hasLocalDevTools && <LocalDevTools />}
                <WalletButton />
              </div>
            </div>
          </header>
          <main id="main" className="siteFrame mainContent">
            {children}
          </main>
          <footer className="siteFooter">
            <div className="siteFrame">
              <span>Built at ETHGlobal Agentic Markets 2026</span>
              <a className="textLink" href="https://github.com/mgnfy-view/vane">
                GitHub ↗
              </a>
            </div>
          </footer>
        </WalletProvider>
      </body>
    </html>
  )
}
