import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildClearCoverCapsParameters,
  buildClearCoverCaps,
} from '../build/buildClearCoverCaps.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeClearCoverCaps. */
export type WriteClearCoverCapsParameters = BuildClearCoverCapsParameters

/** Confirmed transaction receipt with logs. */
export type WriteClearCoverCapsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteClearCoverCapsErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit removal of per-feed wallet cap overrides.
 * @example await writeClearCoverCaps(client, parameters)
 */
export async function writeClearCoverCaps(
  client: VaneClient,
  parameters: WriteClearCoverCapsParameters,
): Promise<WriteClearCoverCapsReturnType> {
  return writeCall(client, {
    build: () => buildClearCoverCaps(client, parameters),
  })
}
