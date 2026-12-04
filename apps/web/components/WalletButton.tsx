'use client'

import { Wallet } from 'lucide-react'
import { type ReactNode } from 'react'
import { useConnect, useConnection, useConnectors, useDisconnect } from 'wagmi'

import { short } from '../lib/format'

/** Connect an injected wallet and display its address in the navigation. */
export function WalletButton(): ReactNode {
  const { address } = useConnection()
  const connectors = useConnectors()
  const connect = useConnect()
  const disconnect = useDisconnect()
  const connector =
    connectors.find(({ id }) => id !== 'injected') ?? connectors[0]

  return (
    <div className="walletControl">
      <button
        className="button buttonWallet"
        type="button"
        disabled={connect.isPending || (!address && !connector)}
        onClick={() => {
          if (address) disconnect.mutate()
          else if (connector) connect.mutate({ connector })
        }}
      >
        <Wallet size={16} aria-hidden />
        {address
          ? short(address)
          : connect.isPending
            ? 'Connecting…'
            : 'Connect wallet'}
      </button>
      {connect.isError && !address && (
        <span className="walletError" role="status">
          Connect using an installed browser wallet.
        </span>
      )}
    </div>
  )
}
