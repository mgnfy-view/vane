import { type Address } from 'viem'

import { type Call } from './types.js'

/** Versioned payload authenticated by the server after encoding. */
export type SignRequest = {
  /** Payload version. */
  readonly version: 1
  /** Hedera EVM chain ID expected by the signer. */
  readonly chainId: number
  /** Expected signer address. */
  readonly signer: Address
  /** Exclusive expiry as Unix seconds. */
  readonly deadline: bigint
  /** Short title supplied by the server. */
  readonly label: string
  /** Ordered unsigned transactions. */
  readonly calls: readonly Call[]
}

/** Maximum base64url payload length in characters. */
export const maxSignPayloadLength = 96_000
