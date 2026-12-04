import { type Address, type ContractFunctionReturnType, getAddress } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { type RiskLimits } from '../../types.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

// ==================== Types ====================

/** Parameters for the vault read. */
export type ReadVaultParameters = {
  /** Owner EVM address. */
  readonly owner: Address
}

type LensVault = ContractFunctionReturnType<
  typeof abis.lens,
  'view',
  'getVault'
>

/** Decoded vault state. */
export type ReadVaultReturnType = Omit<LensVault, 'feeds'> & {
  /** Per-model vault state and limits. */
  readonly feeds: readonly (Omit<LensVault['feeds'][number], 'limits'> & {
    /** Risk limits with raw bigint rates. */
    readonly limits: RiskLimits
  })[]
}

/** A failed contract read or unavailable relay. */
export type ReadVaultErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Read the underwriter vault belonging to an owner.
 * @example await readVault(client, { owner })
 */
export async function readVault(
  client: VaneClient,
  parameters: ReadVaultParameters,
): Promise<ReadVaultReturnType> {
  const { owner } = parameters
  const address = getAddress(owner)
  return readAtBlock(client, `vault:${address}`, async (selection) => {
    const vault = await client.publicClient.readContract({
      abi: abis.lens,
      address: client.deployment.lens,
      functionName: 'getVault',
      args: [address],
      ...selection,
    })
    return {
      ...vault,
      feeds: vault.feeds.map(({ limits, ...feed }) => ({
        ...feed,
        limits: {
          ...limits,
          minPremiumRateBps: BigInt(limits.minPremiumRateBps),
          maxIndexMoveBps: BigInt(limits.maxIndexMoveBps),
        },
      })),
    }
  })
}
