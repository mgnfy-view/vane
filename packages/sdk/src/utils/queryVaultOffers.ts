import { type Address, type ContractFunctionReturnType } from 'viem'

import { abis } from '../constants/abis.js'
import { type VaneClient } from '../createVaneClient.js'

/** Offer rows for one registered vault. */
export type VaultOffers = ContractFunctionReturnType<
  typeof abis.lens,
  'view',
  'getVaultOffers'
>

/** Fetch a single vault's bounded offer list at the board's chosen block. */
export async function queryVaultOffers(
  client: VaneClient,
  { vault, epoch }: { vault: Address; epoch: bigint },
  selection: { blockNumber: bigint } | { blockTag: 'latest' },
): Promise<VaultOffers> {
  return client.publicClient.readContract({
    abi: abis.lens,
    address: client.deployment.lens,
    functionName: 'getVaultOffers',
    args: [vault, epoch],
    ...selection,
  })
}
