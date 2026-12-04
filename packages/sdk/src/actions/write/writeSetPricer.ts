import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSetPricerParameters,
  buildSetPricer,
} from '../build/buildSetPricer.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSetPricer. */
export type WriteSetPricerParameters = BuildSetPricerParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetPricerReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetPricerErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit an update to the vault pricer.
 * @example await writeSetPricer(client, parameters)
 */
export async function writeSetPricer(
  client: VaneClient,
  parameters: WriteSetPricerParameters,
): Promise<WriteSetPricerReturnType> {
  return writeCall(client, { build: () => buildSetPricer(client, parameters) })
}
