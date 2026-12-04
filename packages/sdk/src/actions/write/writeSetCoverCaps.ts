import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSetCoverCapsParameters,
  buildSetCoverCaps,
} from '../build/buildSetCoverCaps.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSetCoverCaps. */
export type WriteSetCoverCapsParameters = BuildSetCoverCapsParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetCoverCapsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetCoverCapsErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit per-feed wallet cap overrides.
 * @example await writeSetCoverCaps(client, parameters)
 */
export async function writeSetCoverCaps(
  client: VaneClient,
  parameters: WriteSetCoverCapsParameters,
): Promise<WriteSetCoverCapsReturnType> {
  return writeCall(client, {
    build: () => buildSetCoverCaps(client, parameters),
  })
}
