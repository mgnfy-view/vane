import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildTransferHbarParameters,
  buildTransferHbar,
} from '../build/buildTransferHbar.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeTransferHbar. */
export type WriteTransferHbarParameters = BuildTransferHbarParameters

/** Confirmed transaction receipt with logs. */
export type WriteTransferHbarReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteTransferHbarErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit a native HBAR transfer.
 * @example await writeTransferHbar(client, parameters)
 */
export async function writeTransferHbar(
  client: VaneClient,
  parameters: WriteTransferHbarParameters,
): Promise<WriteTransferHbarReturnType> {
  return writeCall(client, {
    build: () => buildTransferHbar(client, parameters),
  })
}
