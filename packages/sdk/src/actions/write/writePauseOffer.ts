import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildPauseOfferParameters,
  buildPauseOffer,
} from '../build/buildPauseOffer.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writePauseOffer. */
export type WritePauseOfferParameters = BuildPauseOfferParameters

/** Confirmed transaction receipt with logs. */
export type WritePauseOfferReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WritePauseOfferErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a pause for one vault offer.
 * @example await writePauseOffer(client, parameters)
 */
export async function writePauseOffer(
  client: VaneClient,
  parameters: WritePauseOfferParameters,
): Promise<WritePauseOfferReturnType> {
  return writeCall(client, { build: () => buildPauseOffer(client, parameters) })
}
