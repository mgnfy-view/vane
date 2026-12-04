import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSettleBatchParameters,
  type BuildSettlePositionParameters,
  buildSettleBatch,
  buildSettlePosition,
} from '../build/settlement.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

/** Transaction inputs for writeSettlePosition. */
export type WriteSettlePositionParameters = BuildSettlePositionParameters

/** Confirmed transaction receipt with logs. */
export type WriteSettlePositionReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSettlePositionErrorType = VaneErrorType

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

/** Transaction inputs for writeSettleBatch. */
export type WriteSettleBatchParameters = BuildSettleBatchParameters

/** Confirmed transaction receipt with logs. */
export type WriteSettleBatchReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSettleBatchErrorType = VaneErrorType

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
