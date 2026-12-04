import { type Address } from 'viem'

import { maxFeedsPerAction } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type RiskLimits, type SetupStep } from '../../types.js'
import { assertCount } from '../../utils/assertCount.js'
import { resolveCreation } from '../../utils/resolveCreation.js'
import {
  type BuildCreateVaultParameters,
  buildCreateVault,
} from './buildCreateVault.js'
import { buildSetRiskLimits } from './buildSetRiskLimits.js'
import { buildTransferHbar } from './buildTransferHbar.js'
import { buildTransferUsdc } from './buildTransferUsdc.js'

// ==================== Types ====================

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

// ==================== Action ====================

/**
 * Build vault creation, risk setup, USDC funding, and pricer funding in order.
 * @example buildSetupVault(client, parameters)
 */
export function buildSetupVault(
  client: VaneClient,
  parameters: BuildSetupVaultParameters,
): BuildSetupVaultReturnType {
  const { owner, pricer, limits, amountUsdc, valueWeibar } = parameters
  assertCount(limits.length, 1, maxFeedsPerAction, 'Vault risk limits')

  return [
    { kind: 'call', call: buildCreateVault(client, parameters) },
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
      call: buildTransferHbar(client, { recipient: pricer, valueWeibar }),
    },
  ]
}
