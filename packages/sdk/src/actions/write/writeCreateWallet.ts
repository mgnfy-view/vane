import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildCreateWalletParameters,
  buildCreateWallet,
} from '../build/buildCreateWallet.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeCreateWallet. */
export type WriteCreateWalletParameters = BuildCreateWalletParameters

/** Confirmed transaction receipt with logs. */
export type WriteCreateWalletReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteCreateWalletErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a nonpayable policy wallet creation.
 * @example await writeCreateWallet(client, parameters)
 */
export async function writeCreateWallet(
  client: VaneClient,
  parameters: WriteCreateWalletParameters,
): Promise<WriteCreateWalletReturnType> {
  return writeCall(client, {
    build: () => buildCreateWallet(client, parameters),
  })
}
