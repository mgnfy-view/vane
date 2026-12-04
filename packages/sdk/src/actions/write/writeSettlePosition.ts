import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSettlePositionParameters,
  buildSettlePosition,
} from '../build/buildSettlePosition.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSettlePosition. */
export type WriteSettlePositionParameters = BuildSettlePositionParameters

/** Confirmed transaction receipt with logs. */
export type WriteSettlePositionReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSettlePositionErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit settlement for a single position.
 * @example await writeSettlePosition(client, parameters)
 */
export async function writeSettlePosition(
  client: VaneClient,
  parameters: WriteSettlePositionParameters,
): Promise<WriteSettlePositionReturnType> {
  return writeCall(client, {
    build: () => buildSettlePosition(client, parameters),
  })
}
