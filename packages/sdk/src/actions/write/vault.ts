import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'
import {
  type BuildClaimPayoutParameters,
  type BuildCreateVaultParameters,
  type BuildSetPricerParameters,
  type BuildSetRiskLimitsParameters,
  type BuildSetSalesPausedParameters,
  type BuildWithdrawUnlockedParameters,
  buildClaimPayout,
  buildCreateVault,
  buildSetPricer,
  buildSetRiskLimits,
  buildSetSalesPaused,
  buildWithdrawUnlocked,
} from '../build/vault.js'
import { type WriteCallReturnType, writeCall } from './writeCall.js'

/** Transaction inputs for writeCreateVault. */
export type WriteCreateVaultParameters = BuildCreateVaultParameters

/** Confirmed transaction receipt with logs. */
export type WriteCreateVaultReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteCreateVaultErrorType = VaneErrorType

/**
 * Submit a nonpayable underwriter vault creation.
 * @example await writeCreateVault(client, parameters)
 */
export async function writeCreateVault(
  client: VaneClient,
  parameters: WriteCreateVaultParameters,
): Promise<WriteCreateVaultReturnType> {
  return writeCall(client, {
    build: () => buildCreateVault(client, parameters),
  })
}

/** Transaction inputs for writeSetPricer. */
export type WriteSetPricerParameters = BuildSetPricerParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetPricerReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetPricerErrorType = VaneErrorType

/**
 * Submit an update to the vault pricer.
 * @example await writeSetPricer(client, parameters)
 */
export async function writeSetPricer(
  client: VaneClient,
  parameters: WriteSetPricerParameters,
): Promise<WriteSetPricerReturnType> {
  return writeCall(client, { build: () => buildSetPricer(client, parameters) })
}

/** Transaction inputs for writeSetRiskLimits. */
export type WriteSetRiskLimitsParameters = BuildSetRiskLimitsParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetRiskLimitsReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetRiskLimitsErrorType = VaneErrorType

/**
 * Submit a vault risk limits update for one feed.
 * @example await writeSetRiskLimits(client, parameters)
 */
export async function writeSetRiskLimits(
  client: VaneClient,
  parameters: WriteSetRiskLimitsParameters,
): Promise<WriteSetRiskLimitsReturnType> {
  return writeCall(client, {
    build: () => buildSetRiskLimits(client, parameters),
  })
}

/** Transaction inputs for writeSetSalesPaused. */
export type WriteSetSalesPausedParameters = BuildSetSalesPausedParameters

/** Confirmed transaction receipt with logs. */
export type WriteSetSalesPausedReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteSetSalesPausedErrorType = VaneErrorType

/**
 * Submit a vault-wide sales pause or resume.
 * @example await writeSetSalesPaused(client, parameters)
 */
export async function writeSetSalesPaused(
  client: VaneClient,
  parameters: WriteSetSalesPausedParameters,
): Promise<WriteSetSalesPausedReturnType> {
  return writeCall(client, {
    build: () => buildSetSalesPaused(client, parameters),
  })
}

/** Transaction inputs for writeWithdrawUnlocked. */
export type WriteWithdrawUnlockedParameters = BuildWithdrawUnlockedParameters

/** Confirmed transaction receipt with logs. */
export type WriteWithdrawUnlockedReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteWithdrawUnlockedErrorType = VaneErrorType

/**
 * Submit an unlocked vault capital withdrawal to its owner.
 * @example await writeWithdrawUnlocked(client, parameters)
 */
export async function writeWithdrawUnlocked(
  client: VaneClient,
  parameters: WriteWithdrawUnlockedParameters,
): Promise<WriteWithdrawUnlockedReturnType> {
  return writeCall(client, {
    build: () => buildWithdrawUnlocked(client, parameters),
  })
}

/** Transaction inputs for writeClaimPayout. */
export type WriteClaimPayoutParameters = BuildClaimPayoutParameters

/** Confirmed transaction receipt with logs. */
export type WriteClaimPayoutReturnType = WriteCallReturnType

/** Validation, simulation, submission, or confirmation failure. */
export type WriteClaimPayoutErrorType = VaneErrorType

/**
 * Submit a retry of a deferred payout.
 * @example await writeClaimPayout(client, parameters)
 */
export async function writeClaimPayout(
  client: VaneClient,
  parameters: WriteClaimPayoutParameters,
): Promise<WriteClaimPayoutReturnType> {
  return writeCall(client, {
    build: () => buildClaimPayout(client, parameters),
  })
}
