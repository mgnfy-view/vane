import { type Chain } from 'viem'
import { hederaTestnet } from 'viem/chains'

export { hederaTestnet }

/** Hedera network supported by Vane. */
export type Network = 'testnet'

/** Testnet chain, Mirror Node, and explorer configuration. */
export const networks: Readonly<
  Record<
    Network,
    {
      /** viem chain and relay configuration. */
      readonly chain: Chain
      /** Mirror Node REST base URL. */
      readonly mirrorUrl: string
      /** HashScan base URL. */
      readonly hashScanUrl: string
    }
  >
> = {
  testnet: {
    chain: hederaTestnet,
    mirrorUrl: 'https://testnet.mirrornode.hedera.com',
    hashScanUrl: 'https://hashscan.io/testnet',
  },
} as const
