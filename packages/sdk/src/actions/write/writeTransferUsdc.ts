import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildTransferUsdcParameters,
  buildTransferUsdc,
} from '../build/buildTransferUsdc.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeTransferUsdc. */
export type WriteTransferUsdcParameters = BuildTransferUsdcParameters

/** Confirmed transaction receipt with logs. */
export type WriteTransferUsdcReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteTransferUsdcErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit an ERC-20 USDC transfer.
 * @example await writeTransferUsdc(client, parameters)
 */
export async function writeTransferUsdc(
  client: VaneClient,
  parameters: WriteTransferUsdcParameters,
): Promise<WriteTransferUsdcReturnType> {
  return writeCall(client, {
    build: () => buildTransferUsdc(client, parameters),
  })
}
