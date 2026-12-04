import { networks } from './constants/networks.js'

/** HashScan link builders scoped to a Hedera network. */
export type Links = {
  /** Build a link for a transaction hash or native transaction ID. */
  readonly tx: (id: string) => string
  /** Build a link for an account ID or EVM address. */
  readonly account: (id: string) => string
  /** Build a link for a native topic ID. */
  readonly topic: (id: string) => string
  /** Build a link for a contract ID or EVM address. */
  readonly contract: (id: string) => string
}

/** Bind link builders to the configured HashScan network. */
export function makeLinks(): Links {
  const url = (kind: string, id: string) =>
    `${networks.testnet.hashScanUrl}/${kind}/${encodeURIComponent(id)}`

  return {
    tx: (id: string) => url('transaction', id),
    account: (id: string) => url('account', id),
    topic: (id: string) => url('topic', id),
    contract: (id: string) => url('contract', id),
  }
}
