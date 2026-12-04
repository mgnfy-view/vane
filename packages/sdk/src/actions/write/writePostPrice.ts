import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildPostPriceParameters,
  buildPostPrice,
} from '../build/buildPostPrice.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writePostPrice. */
export type WritePostPriceParameters = BuildPostPriceParameters

/** Confirmed transaction receipt with logs. */
export type WritePostPriceReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WritePostPriceErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit an offer publication for a vault.
 * @example await writePostPrice(client, parameters)
 */
export async function writePostPrice(
  client: VaneClient,
  parameters: WritePostPriceParameters,
): Promise<WritePostPriceReturnType> {
  return writeCall(client, { build: () => buildPostPrice(client, parameters) })
}
