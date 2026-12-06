import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildTransferHbarParameters,
  type BuildTransferUsdcParameters,
  buildTransferHbar,
  buildTransferUsdc,
} from '../build/transfers.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

/** Transaction inputs for writeTransferHbar. */
export type WriteTransferHbarParameters = Omit<
  BuildTransferHbarParameters,
  'sender'
>

/** Confirmed transaction receipt with logs. */
export type WriteTransferHbarReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteTransferHbarErrorType = VaneErrorType

/**
 * Submit a native HBAR transfer.
 * @example await writeTransferHbar(client, parameters)
 */
export async function writeTransferHbar(
  client: VaneClient,
  parameters: WriteTransferHbarParameters,
): Promise<WriteTransferHbarReturnType> {
  return writeCall(client, {
    build: (sender) => buildTransferHbar(client, { ...parameters, sender }),
  })
}

/** Transaction inputs for writeTransferUsdc. */
export type WriteTransferUsdcParameters = BuildTransferUsdcParameters

/** Confirmed transaction receipt with logs. */
export type WriteTransferUsdcReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteTransferUsdcErrorType = VaneErrorType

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
