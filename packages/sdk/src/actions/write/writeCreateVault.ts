import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildCreateVaultParameters,
  buildCreateVault,
} from '../build/buildCreateVault.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeCreateVault. */
export type WriteCreateVaultParameters = BuildCreateVaultParameters

/** Confirmed transaction receipt with logs. */
export type WriteCreateVaultReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteCreateVaultErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a nonpayable underwriter vault creation.
 * @example await writeCreateVault(client, parameters)
 */
export async function writeCreateVault(
  client: VaneClient,
  parameters: WriteCreateVaultParameters,
): Promise<WriteCreateVaultReturnType> {
  return writeCall(client, {
    build: () => buildCreateVault(client, parameters),
  })
}
