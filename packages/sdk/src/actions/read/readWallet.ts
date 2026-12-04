import { type Address, type ContractFunctionReturnType, getAddress } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { type Limits } from '../../types.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

// ==================== Types ====================

/** Parameters for the wallet read. */
export type ReadWalletParameters = {
  /** Owner EVM address. */
  readonly owner: Address
}

type LensWallet = ContractFunctionReturnType<
  typeof abis.lens,
  'view',
  'getWallet'
>

/** Decoded wallet state. */
export type ReadWalletReturnType = Omit<LensWallet, 'limits'> & {
  /** Wallet-wide purchase limits. */
  readonly limits: Limits
}

/** A failed contract read or unavailable relay. */
export type ReadWalletErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Read the policy wallet belonging to an owner.
 * @example await readWallet(client, { owner })
 */
export async function readWallet(
  client: VaneClient,
  parameters: ReadWalletParameters,
): Promise<ReadWalletReturnType> {
  const { owner } = parameters
  const address = getAddress(owner)
  return readAtBlock(client, `wallet:${address}`, async (selection) => {
    const wallet = await client.publicClient.readContract({
      abi: abis.lens,
      address: client.deployment.lens,
      functionName: 'getWallet',
      args: [address],
      ...selection,
    })
    return {
      ...wallet,
      limits: {
        ...wallet.limits,
        maxPremiumRateBps: BigInt(wallet.limits.maxPremiumRateBps),
      },
    }
  })
}
