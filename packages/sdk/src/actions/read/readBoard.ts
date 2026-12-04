import { type Address } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  queryVaultOffers,
  type VaultOffers,
} from '../../utils/queryVaultOffers.js'
import { readAtBlock } from '../../utils/readAtBlock.js'

// ==================== Types ====================

/** Offer board selection. */
export type ReadBoardParameters = {
  /** Zero-based auction epoch. */
  readonly epoch: bigint
}

/** Offer groups from successful vaults and addresses to retry. */
export type ReadBoardReturnType = {
  /** Successful offer groups in vault registry order. */
  readonly groups: readonly {
    readonly vault: Address
    readonly offers: VaultOffers
  }[]
  /** Vault addresses whose offer reads failed. */
  readonly failedVaults: readonly Address[]
  /** Pinned block height, absent when using latest. */
  readonly blockNumber?: bigint
}

/** The relay or market registry is unavailable. */
export type ReadBoardErrorType = VaneErrorType

// ==================== Constants ====================

const boardConcurrency = 4

// ==================== Action ====================

/**
 * Read each vault separately so one failing vault does not hide the rest.
 * @example await readBoard(client, { epoch: 0n })
 */
export async function readBoard(
  client: VaneClient,
  parameters: ReadBoardParameters,
): Promise<ReadBoardReturnType> {
  const { epoch } = parameters
  return readAtBlock(
    client,
    `board:${epoch}`,
    async (selection): Promise<ReadBoardReturnType> => {
      const vaults = await client.publicClient.readContract({
        abi: abis.market,
        address: client.deployment.market,
        functionName: 'vaults',
        ...selection,
      })

      const groups: { vault: Address; offers: VaultOffers }[] = []
      const failedVaults: Address[] = []
      for (let offset = 0; offset < vaults.length; offset += boardConcurrency) {
        const batch = vaults.slice(offset, offset + boardConcurrency)
        const results = await Promise.all(
          batch.map(async (vault) => {
            try {
              return {
                ok: true,
                vault,
                offers: await queryVaultOffers(
                  client,
                  { vault, epoch },
                  selection,
                ),
              } as const
            } catch {
              return { ok: false, vault } as const
            }
          }),
        )
        for (const result of results) {
          if (result.ok)
            groups.push({ vault: result.vault, offers: result.offers })
          else failedVaults.push(result.vault)
        }
      }

      return {
        groups,
        failedVaults,
        ...('blockNumber' in selection
          ? { blockNumber: selection.blockNumber }
          : {}),
      }
    },
    (result) => result.failedVaults.length === 0,
  )
}
