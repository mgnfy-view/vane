import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSetSalesPausedParameters,
  buildSetSalesPaused,
} from '../build/buildSetSalesPaused.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSetSalesPaused. */
export type WriteSetSalesPausedParameters = BuildSetSalesPausedParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetSalesPausedReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetSalesPausedErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a vault-wide sales pause or resume.
 * @example await writeSetSalesPaused(client, parameters)
 */
export async function writeSetSalesPaused(
  client: VaneClient,
  parameters: WriteSetSalesPausedParameters,
): Promise<WriteSetSalesPausedReturnType> {
  return writeCall(client, {
    build: () => buildSetSalesPaused(client, parameters),
  })
}
