import { type ContractFunctionReturnType } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

// ==================== Types ====================

/** Decoded epoch state. */
export type ReadEpochReturnType = ContractFunctionReturnType<
  typeof abis.lens,
  'view',
  'getEpoch'
>

/** A failed contract read or unavailable relay. */
export type ReadEpochErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Read the current epoch and its sale and cover boundaries.
 * @example await readEpoch(client)
 */
export async function readEpoch(
  client: VaneClient,
): Promise<ReadEpochReturnType> {
  return readAtBlock(client, 'epoch', (selection) =>
    client.publicClient.readContract({
      abi: abis.lens,
      address: client.deployment.lens,
      functionName: 'getEpoch',
      ...selection,
    }),
  )
}
