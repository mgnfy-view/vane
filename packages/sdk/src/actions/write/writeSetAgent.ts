import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildSetAgentParameters,
  buildSetAgent,
} from '../build/buildSetAgent.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

// ==================== Types ====================

/** Transaction inputs for writeSetAgent. */
export type WriteSetAgentParameters = BuildSetAgentParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetAgentReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetAgentErrorType = VaneErrorType

// ==================== Action ====================

/**
 * Submit an update to the wallet buyer agent.
 * @example await writeSetAgent(client, parameters)
 */
export async function writeSetAgent(
  client: VaneClient,
  parameters: WriteSetAgentParameters,
): Promise<WriteSetAgentReturnType> {
  return writeCall(client, { build: () => buildSetAgent(client, parameters) })
}
