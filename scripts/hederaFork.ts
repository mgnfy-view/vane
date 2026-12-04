/** Hedera mainnet state used by both the USDC facade and HTS storage adapter. */
export const hederaFork = {
  block: 72_433_403,
  chainId: 295,
  hts: '0x0000000000000000000000000000000000000167',
  usdc: '0x000000000000000000000000000000000006f89a',
  rpcUrl: 'https://mainnet.hashio.io/api',
  mirrorUrl: 'https://mainnet.mirrornode.hedera.com/api/v1/',
} as const
