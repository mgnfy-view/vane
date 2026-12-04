import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildClaimPayoutParameters,
  buildClaimPayout,
} from '../build/buildClaimPayout.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeClaimPayout. */
export type WriteClaimPayoutParameters = BuildClaimPayoutParameters

/** Confirmed transaction receipt with logs. */
export type WriteClaimPayoutReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteClaimPayoutErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a retry of a deferred payout.
 * @example await writeClaimPayout(client, parameters)
 */
export async function writeClaimPayout(
  client: VaneClient,
  parameters: WriteClaimPayoutParameters,
): Promise<WriteClaimPayoutReturnType> {
  return writeCall(client, {
    build: () => buildClaimPayout(client, parameters),
  })
}
