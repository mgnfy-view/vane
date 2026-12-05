import { concatHex, type Hex, toFunctionSelector, toHex } from 'viem'

/** Hedera Testnet state used by both the USDC facade and HTS storage adapter. */
export const hederaFork = {
  block: 43_922_759,
  chainId: 296,
  hts: '0x0000000000000000000000000000000000000167',
  usdc: '0x0000000000000000000000000000000000068cda',
  rpcUrl: 'https://testnet.hashio.io/api',
  mirrorUrl: 'https://testnet.mirrornode.hedera.com/api/v1/',
} as const

/** Locate a token storage slot in the local HTS emulator. */
export function forkTokenSlot(
  accountId: number,
  signature: 'balanceOf(address)' | 'isAssociated()',
): Hex {
  return concatHex([
    toFunctionSelector(signature),
    toHex(accountId, { size: 28 }),
  ])
}
