import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSetRiskLimitsParameters,
  buildSetRiskLimits,
} from '../build/buildSetRiskLimits.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSetRiskLimits. */
export type WriteSetRiskLimitsParameters = BuildSetRiskLimitsParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetRiskLimitsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetRiskLimitsErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a vault risk limits update for one feed.
 * @example await writeSetRiskLimits(client, parameters)
 */
export async function writeSetRiskLimits(
  client: VaneClient,
  parameters: WriteSetRiskLimitsParameters,
): Promise<WriteSetRiskLimitsReturnType> {
  return writeCall(client, {
    build: () => buildSetRiskLimits(client, parameters),
  })
}
