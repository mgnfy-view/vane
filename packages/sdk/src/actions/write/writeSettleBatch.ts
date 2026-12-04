import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSettleBatchParameters,
  buildSettleBatch,
} from '../build/buildSettleBatch.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSettleBatch. */
export type WriteSettleBatchParameters = BuildSettleBatchParameters

/** Confirmed transaction receipt with logs. */
export type WriteSettleBatchReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSettleBatchErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a bounded settlement batch.
 * @example await writeSettleBatch(client, parameters)
 */
export async function writeSettleBatch(
  client: VaneClient,
  parameters: WriteSettleBatchParameters,
): Promise<WriteSettleBatchReturnType> {
  return writeCall(client, {
    build: () => buildSettleBatch(client, parameters),
  })
}
