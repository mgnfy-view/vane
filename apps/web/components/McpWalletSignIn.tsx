'use client'

import { type ReactNode, useState } from 'react'
import { createSiweMessage } from 'viem/siwe'
import { useConnect, useConnection, useConnectors, useSignMessage } from 'wagmi'

import { walletAuthClient } from '../lib/mcpAuthClient'

/** Sign in from the same Wagmi configuration used to approve Vane transactions. */
export function McpWalletSignIn({
  chainId,
  resource,
}: {
  readonly chainId: number
  readonly resource: string
}): ReactNode {
  const { address, connector } = useConnection()
  const connectors = useConnectors()
  const named = connectors.filter(({ id }) => id !== 'injected')
  const wallets = named.length ? named : connectors
  const connect = useConnect()
  const sign = useSignMessage()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  async function signIn() {
    if (!address || !connector) return
    setBusy(true)
    setProblem('')
    try {
      const { data: challenge, error: nonceError } =
        await walletAuthClient.siwe.nonce()
      if (nonceError || !challenge?.nonce)
        throw new Error('Could not start wallet sign-in.')
      const message = createSiweMessage({
        address,
        chainId,
        domain: window.location.host,
        nonce: challenge.nonce,
        uri: resource,
        version: '1',
        expirationTime: new Date(Date.now() + 120_000),
        statement: 'Sign in to Vane for MCP authorization.',
      })
      const signature = await sign.mutateAsync({
        account: address,
        connector,
        message,
      })
      const { error } = await walletAuthClient.siwe.verify({
        message,
        signature,
      })
      if (error) throw new Error('Could not verify the wallet signature.')
      // The SIWE endpoint accepts only the signed message. Consent validates the original OAuth query.
      window.location.assign(`/mcp/consent${window.location.search}`)
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : 'Wallet sign-in failed.',
      )
      setBusy(false)
    }
  }

  return (
    <section className="panel mcpWalletAuth">
      <div className="buttonRow">
        {wallets.map((wallet) => (
          <button
            className="button"
            type="button"
            key={wallet.uid}
            disabled={
              busy || connect.isPending || connector?.uid === wallet.uid
            }
            onClick={() => {
              setProblem('')
              connect.mutate({ connector: wallet })
            }}
          >
            {wallet.id === 'injected'
              ? 'Connect wallet'
              : `Connect ${wallet.name}`}
          </button>
        ))}
      </div>
      {address && <p className="figure signHint">{address}</p>}
      <button
        className="button buttonPrimary"
        type="button"
        disabled={!address || busy || connect.isPending}
        onClick={signIn}
      >
        {busy ? 'Waiting for your wallet…' : 'Sign in with wallet'}
      </button>
      {(problem || connect.isError) && (
        <p className="warning" role="alert">
          {problem || 'Could not connect. Check your browser wallet.'}
        </p>
      )}
    </section>
  )
}
