import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSetLimitsParameters,
  buildSetLimits,
} from '../build/buildSetLimits.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSetLimits. */
export type WriteSetLimitsParameters = BuildSetLimitsParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetLimitsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetLimitsErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a wallet-wide limits update.
 * @example await writeSetLimits(client, parameters)
 */
export async function writeSetLimits(
  client: VaneClient,
  parameters: WriteSetLimitsParameters,
): Promise<WriteSetLimitsReturnType> {
  return writeCall(client, { build: () => buildSetLimits(client, parameters) })
}
