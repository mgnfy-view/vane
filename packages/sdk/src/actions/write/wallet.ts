import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildBuyCoverParameters,
  type BuildClearCoverCapsParameters,
  type BuildCreateWalletParameters,
  type BuildSetAgentParameters,
  type BuildSetCoverCapsParameters,
  type BuildSetLimitsParameters,
  type BuildWithdrawParameters,
  buildBuyCover,
  buildClearCoverCaps,
  buildCreateWallet,
  buildSetAgent,
  buildSetCoverCaps,
  buildSetLimits,
  buildWithdraw,
} from '../build/wallet.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

/** Transaction inputs for writeCreateWallet. */
export type WriteCreateWalletParameters = BuildCreateWalletParameters

/** Confirmed transaction receipt with logs. */
export type WriteCreateWalletReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteCreateWalletErrorType = VaneErrorType

/**
 * Submit a nonpayable policy wallet creation.
 * @example await writeCreateWallet(client, parameters)
 */
export async function writeCreateWallet(
  client: VaneClient,
  parameters: WriteCreateWalletParameters,
): Promise<WriteCreateWalletReturnType> {
  return writeCall(client, {
    build: () => buildCreateWallet(client, parameters),
  })
}

/** Transaction inputs for writeSetAgent. */
export type WriteSetAgentParameters = BuildSetAgentParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetAgentReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetAgentErrorType = VaneErrorType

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

/** Transaction inputs for writeSetLimits. */
export type WriteSetLimitsParameters = BuildSetLimitsParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetLimitsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetLimitsErrorType = VaneErrorType

/**
 * Submit a wallet-wide limits update.
 * @example await writeSetLimits(client, parameters)
 */
export async function writeSetLimits(
  client: VaneClient,
  parameters: WriteSetLimitsParameters,
): Promise<WriteSetLimitsReturnType> {
  return writeCall(client, { build: () => buildSetLimits(client, parameters) })
}

/** Transaction inputs for writeSetCoverCaps. */
export type WriteSetCoverCapsParameters = BuildSetCoverCapsParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetCoverCapsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetCoverCapsErrorType = VaneErrorType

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

/** Transaction inputs for writeClearCoverCaps. */
export type WriteClearCoverCapsParameters = BuildClearCoverCapsParameters

/** Confirmed transaction receipt with logs. */
export type WriteClearCoverCapsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteClearCoverCapsErrorType = VaneErrorType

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

/** Transaction inputs for writeBuyCover. */
export type WriteBuyCoverParameters = BuildBuyCoverParameters

/** Confirmed transaction receipt with logs. */
export type WriteBuyCoverReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteBuyCoverErrorType = VaneErrorType

/**
 * Submit a policy wallet cover purchase.
 * @example await writeBuyCover(client, parameters)
 */
export async function writeBuyCover(
  client: VaneClient,
  parameters: WriteBuyCoverParameters,
): Promise<WriteBuyCoverReturnType> {
  return writeCall(client, { build: () => buildBuyCover(client, parameters) })
}

/** Transaction inputs for writeWithdraw. */
export type WriteWithdrawParameters = BuildWithdrawParameters

/** Confirmed transaction receipt with logs. */
export type WriteWithdrawReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteWithdrawErrorType = VaneErrorType

/**
 * Submit a policy wallet withdrawal to its owner.
 * @example await writeWithdraw(client, parameters)
 */
export async function writeWithdraw(
  client: VaneClient,
  parameters: WriteWithdrawParameters,
): Promise<WriteWithdrawReturnType> {
  return writeCall(client, { build: () => buildWithdraw(client, parameters) })
}
