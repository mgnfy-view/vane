import { type ContractFunctionReturnType } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

// ==================== Types ====================

/** Decoded feeds state. */
export type ReadFeedsReturnType = ContractFunctionReturnType<
  typeof abis.lens,
  'view',
  'getFeeds'
>

/** A failed contract read or unavailable relay. */
export type ReadFeedsErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Read the registered model feeds.
 * @example await readFeeds(client)
 */
export async function readFeeds(
  client: VaneClient,
): Promise<ReadFeedsReturnType> {
  return readAtBlock(client, 'feeds', (selection) =>
    client.publicClient.readContract({
      abi: abis.lens,
      address: client.deployment.lens,
      functionName: 'getFeeds',
      ...selection,
    }),
  )
}
