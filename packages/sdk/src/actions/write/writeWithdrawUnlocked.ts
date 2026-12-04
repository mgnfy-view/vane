import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildWithdrawUnlockedParameters,
  buildWithdrawUnlocked,
} from '../build/buildWithdrawUnlocked.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeWithdrawUnlocked. */
export type WriteWithdrawUnlockedParameters = BuildWithdrawUnlockedParameters

/** Confirmed transaction receipt with logs. */
export type WriteWithdrawUnlockedReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteWithdrawUnlockedErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit an unlocked vault capital withdrawal to its owner.
 * @example await writeWithdrawUnlocked(client, parameters)
 */
export async function writeWithdrawUnlocked(
  client: VaneClient,
  parameters: WriteWithdrawUnlockedParameters,
): Promise<WriteWithdrawUnlockedReturnType> {
  return writeCall(client, {
    build: () => buildWithdrawUnlocked(client, parameters),
  })
}
