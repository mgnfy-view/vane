import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxFeedsPerAction } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import {
  type RiskLimits,
  type SetupStep,
  type UnsignedCall,
} from '../../types.js'
import { buildCall, estimateCallGas } from '../../utils/buildCall.js'
import { resolveCreation } from '../../utils/resolveCreation.js'
import { assertCount, toSmallUint } from '../../utils/validateInput.js'
import { buildTransferHbar, buildTransferUsdc } from './transfers.js'

/** Inputs for buildCreateVault. */
export type BuildCreateVaultParameters = {
  /** Pricer EVM address. */
  readonly pricer: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildCreateVaultReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildCreateVaultErrorType = Error

/**
 * Build a nonpayable underwriter vault creation.
 * @example buildCreateVault(client, parameters)
 */
export function buildCreateVault(
  client: VaneClient,
  parameters: BuildCreateVaultParameters,
): BuildCreateVaultReturnType {
  const { pricer, expirySec } = parameters

  return buildCall(
    client,
    'createVault',
    client.deployment.market,
    encodeFunctionData({
      abi: abis.market,
      functionName: 'createVault',
      args: [pricer, expirySec],
    }),
  )
}

/** Vault creation, per-feed risk, and funding inputs. */
export type BuildSetupVaultParameters = BuildCreateVaultParameters & {
  /** Owner expected on the creation receipt. */
  readonly owner: Address
  /** Risk limits to publish for each model feed. */
  readonly limits: readonly {
    /** Model price feed address. */
    readonly feed: Address
    /** Risk limits for the feed. */
    readonly limits: RiskLimits
  }[]
  /** Initial vault funding in USDC base units. */
  readonly amountUsdc: bigint
  /** Pricer funding in relay weibars. */
  readonly valueWeibar: bigint
}

/** Ordered vault setup steps. */
export type BuildSetupVaultReturnType = readonly SetupStep[]

/** Invalid configuration or mismatched creation receipt. */
export type BuildSetupVaultErrorType = Error

/**
 * Build vault creation, risk setup, USDC funding, and pricer funding in order.
 * @example buildSetupVault(client, parameters)
 */
export async function buildSetupVault(
  client: VaneClient,
  parameters: BuildSetupVaultParameters,
): Promise<BuildSetupVaultReturnType> {
  const { owner, pricer, limits, amountUsdc, valueWeibar } = parameters
  assertCount(limits.length, 1, maxFeedsPerAction, 'Vault risk limits')

  const create = buildCreateVault(client, parameters)
  const { gas } = await estimateCallGas(client, { sender: owner, call: create })
  return [
    { kind: 'call', call: { ...create, gas } },
    ...limits.map(({ feed, limits }): SetupStep => {
      const configure = buildSetRiskLimits(client, {
        vault: client.deployment.market,
        feed,
        limits,
      })
      return {
        kind: 'afterCreation',
        action: 'setRiskLimits',
        resolve: (receipt) => ({
          ...configure,
          to: resolveCreation(
            client.deployment,
            receipt,
            owner,
            pricer,
            'vault',
          ),
        }),
      }
    }),
    {
      kind: 'afterCreation',
      action: 'transferUsdc',
      resolve: (receipt) => {
        const recipient = resolveCreation(
          client.deployment,
          receipt,
          owner,
          pricer,
          'vault',
        )
        return buildTransferUsdc(client, { recipient, amountUsdc })
      },
    },
    {
      kind: 'call',
      call: await buildTransferHbar(client, {
        sender: owner,
        recipient: pricer,
        valueWeibar,
      }),
    },
  ]
}

/** Inputs for buildSetPricer. */
export type BuildSetPricerParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Pricer EVM address. */
  readonly pricer: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildSetPricerReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetPricerErrorType = Error

/**
 * Build an update to the vault pricer.
 * @example buildSetPricer(client, parameters)
 */
export function buildSetPricer(
  client: VaneClient,
  parameters: BuildSetPricerParameters,
): BuildSetPricerReturnType {
  const { vault, pricer, expirySec } = parameters

  return buildCall(
    client,
    'setPricer',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'setPricer',
      args: [pricer, expirySec],
    }),
  )
}

/** Inputs for buildSetRiskLimits. */
export type BuildSetRiskLimitsParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Model price feed address. */
  readonly feed: Address
  /** New contract limits. */
  readonly limits: RiskLimits
}

/** Encoded call and its gas limit. */
export type BuildSetRiskLimitsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetRiskLimitsErrorType = Error

/**
 * Build a vault risk limits update for one feed.
 * @example buildSetRiskLimits(client, parameters)
 */
export function buildSetRiskLimits(
  client: VaneClient,
  parameters: BuildSetRiskLimitsParameters,
): BuildSetRiskLimitsReturnType {
  const { vault, feed, limits } = parameters

  const terms = {
    ...limits,
    minPremiumRateBps: toSmallUint(limits.minPremiumRateBps, 16),
    maxIndexMoveBps: toSmallUint(limits.maxIndexMoveBps, 32),
  }
  return buildCall(
    client,
    'setRiskLimits',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'setRiskLimits',
      args: [feed, terms],
    }),
  )
}

/** Inputs for buildSetSalesPaused. */
export type BuildSetSalesPausedParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Whether new sales should be paused. */
  readonly isPaused: boolean
}

/** Encoded call and its gas limit. */
export type BuildSetSalesPausedReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetSalesPausedErrorType = Error

/**
 * Build a vault-wide sales pause or resume.
 * @example buildSetSalesPaused(client, parameters)
 */
export function buildSetSalesPaused(
  client: VaneClient,
  parameters: BuildSetSalesPausedParameters,
): BuildSetSalesPausedReturnType {
  const { vault, isPaused } = parameters

  return buildCall(
    client,
    'setSalesPaused',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'setSalesPaused',
      args: [isPaused],
    }),
  )
}

/** Inputs for buildWithdrawUnlocked. */
export type BuildWithdrawUnlockedParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Transfer or withdrawal in USDC base units. */
  readonly amountUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildWithdrawUnlockedReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildWithdrawUnlockedErrorType = Error

/**
 * Build an unlocked vault capital withdrawal to its owner.
 * @example buildWithdrawUnlocked(client, parameters)
 */
export function buildWithdrawUnlocked(
  client: VaneClient,
  parameters: BuildWithdrawUnlockedParameters,
): BuildWithdrawUnlockedReturnType {
  const { vault, amountUsdc } = parameters

  return buildCall(
    client,
    'withdrawUnlocked',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'withdrawUnlocked',
      args: [amountUsdc],
    }),
  )
}

/** Inputs for buildClaimPayout. */
export type BuildClaimPayoutParameters = {
  /** Underwriter vault address. */
  readonly vault: Address
  /** Original payout recipient. */
  readonly beneficiary: Address
}

/** Encoded call and its gas limit. */
export type BuildClaimPayoutReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildClaimPayoutErrorType = Error

/**
 * Build a retry of a deferred payout.
 * @example buildClaimPayout(client, parameters)
 */
export function buildClaimPayout(
  client: VaneClient,
  parameters: BuildClaimPayoutParameters,
): BuildClaimPayoutReturnType {
  const { vault, beneficiary } = parameters

  return buildCall(
    client,
    'claimPayout',
    vault,
    encodeFunctionData({
      abi: abis.vault,
      functionName: 'claimPayout',
      args: [beneficiary],
    }),
  )
}
