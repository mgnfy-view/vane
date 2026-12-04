import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildPauseOfferParameters,
  type BuildPostPriceParameters,
  buildPauseOffer,
  buildPostPrice,
} from '../build/offers.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

/** Transaction inputs for writePostPrice. */
export type WritePostPriceParameters = BuildPostPriceParameters

/** Confirmed transaction receipt with logs. */
export type WritePostPriceReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WritePostPriceErrorType = VaneErrorType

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

/** Transaction inputs for writePauseOffer. */
export type WritePauseOfferParameters = BuildPauseOfferParameters

/** Confirmed transaction receipt with logs. */
export type WritePauseOfferReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WritePauseOfferErrorType = VaneErrorType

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
