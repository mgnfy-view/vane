import { type Chain, defineChain } from 'viem'
import { foundry, hederaTestnet } from 'viem/chains'

export { hederaTestnet }

/** Private Anvil chain for Vane development. */
export const vaneLocal: Chain = defineChain({
  ...foundry,
  name: 'Vane Local Anvil',
  nativeCurrency: {
    ...foundry.nativeCurrency,
    name: 'Hedera',
    symbol: hederaTestnet.nativeCurrency.symbol,
  },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } },
})

/** Chain and services available to each Vane environment. */
export const networks: {
  readonly local: { readonly chain: Chain }
  readonly testnet: {
    readonly chain: Chain
    readonly mirrorUrl: string
    readonly hashScanUrl: string
  }
} = {
  local: { chain: vaneLocal },
  testnet: {
    chain: hederaTestnet,
    mirrorUrl: 'https://testnet.mirrornode.hedera.com',
    hashScanUrl: 'https://hashscan.io/testnet',
  },
} as const

/** Environments supported by the Vane SDK. */
export type Network = keyof typeof networks
