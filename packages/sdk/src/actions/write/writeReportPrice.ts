import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildReportPriceParameters,
  buildReportPrice,
} from '../build/buildReportPrice.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeReportPrice. */
export type WriteReportPriceParameters = BuildReportPriceParameters

/** Confirmed transaction receipt with logs. */
export type WriteReportPriceReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteReportPriceErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a price feed checkpoint update.
 * @example await writeReportPrice(client, parameters)
 */
export async function writeReportPrice(
  client: VaneClient,
  parameters: WriteReportPriceParameters,
): Promise<WriteReportPriceReturnType> {
  return writeCall(client, {
    build: () => buildReportPrice(client, parameters),
  })
}
