import { type Address, getAddress } from 'viem'

import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  queryVaultOffers,
  type VaultOffers,
} from '../../utils/queryVaultOffers.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

/** A registered vault and a zero-based sale epoch. */
export type ReadVaultOffersParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Zero-based sale epoch. */
  readonly epoch: bigint
}

/** Offer rows for the vault. */
export type ReadVaultOffersReturnType = VaultOffers

/** An unavailable vault or relay failure. */
export type ReadVaultOffersErrorType = VaneErrorType

/**
 * Read a single vault's offer list.
 * @example await readVaultOffers(client, { vault, epoch: 0n })
 */
export async function readVaultOffers(
  client: VaneClient,
  parameters: ReadVaultOffersParameters,
): Promise<ReadVaultOffersReturnType> {
  const { vault, epoch } = parameters
  const address = getAddress(vault)
  return readAtBlock(client, `offers:${address}:${epoch}`, (selection) =>
    queryVaultOffers(client, { vault: address, epoch }, selection),
  )
}
