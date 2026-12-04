import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildBuyCoverParameters,
  buildBuyCover,
} from '../build/buildBuyCover.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeBuyCover. */
export type WriteBuyCoverParameters = BuildBuyCoverParameters

/** Confirmed transaction receipt with logs. */
export type WriteBuyCoverReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteBuyCoverErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a policy wallet cover purchase.
 * @example await writeBuyCover(client, parameters)
 */
export async function writeBuyCover(
  client: VaneClient,
  parameters: WriteBuyCoverParameters,
): Promise<WriteBuyCoverReturnType> {
  return writeCall(client, { build: () => buildBuyCover(client, parameters) })
}
