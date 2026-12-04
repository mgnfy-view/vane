import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildWithdrawParameters,
  buildWithdraw,
} from '../build/buildWithdraw.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeWithdraw. */
export type WriteWithdrawParameters = BuildWithdrawParameters

/** Confirmed transaction receipt with logs. */
export type WriteWithdrawReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteWithdrawErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a policy wallet withdrawal to its owner.
 * @example await writeWithdraw(client, parameters)
 */
export async function writeWithdraw(
  client: VaneClient,
  parameters: WriteWithdrawParameters,
): Promise<WriteWithdrawReturnType> {
  return writeCall(client, { build: () => buildWithdraw(client, parameters) })
}
