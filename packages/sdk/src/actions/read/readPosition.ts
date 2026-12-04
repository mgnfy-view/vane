import { type ContractFunctionReturnType } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

// ==================== Types ====================

/** Parameters for the position read. */
export type ReadPositionParameters = {
  /** Global cover position ID. */
  readonly id: bigint
}

/** Decoded position state. */
export type ReadPositionReturnType = ContractFunctionReturnType<
  typeof abis.market,
  'view',
  'positionAt'
>

/** A failed contract read or unavailable relay. */
export type ReadPositionErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Read one cover position.
 * @example await readPosition(client, { id : 0n })
 */
export async function readPosition(
  client: VaneClient,
  parameters: ReadPositionParameters,
): Promise<ReadPositionReturnType> {
  const { id } = parameters
  return readAtBlock(client, `position:${id}`, (selection) =>
    client.publicClient.readContract({
      abi: abis.market,
      address: client.deployment.market,
      functionName: 'positionAt',
      args: [id],
      ...selection,
    }),
  )
}
