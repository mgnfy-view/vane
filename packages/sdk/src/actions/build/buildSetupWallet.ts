import { type Address } from 'viem'

import { type VaneClient } from '../../createVaneClient.js'
import { type SetupStep } from '../../types.js'
import { resolveCreation } from '../../utils/resolveCreation.js'
import {
  type BuildCreateWalletParameters,
  buildCreateWallet,
} from './buildCreateWallet.js'
import { buildTransferHbar } from './buildTransferHbar.js'
import { buildTransferUsdc } from './buildTransferUsdc.js'

// ==================== Types ====================

/** Wallet creation and funding inputs. */
export type BuildSetupWalletParameters = BuildCreateWalletParameters & {
  /** Owner expected on the creation receipt. */
  readonly owner: Address
  /** Initial wallet funding in USDC base units. */
  readonly amountUsdc: bigint
  /** Agent funding in relay weibars. */
  readonly valueWeibar: bigint
}

/** Ordered wallet setup steps. */
export type BuildSetupWalletReturnType = readonly SetupStep[]

/** Invalid configuration or mismatched creation receipt. */
export type BuildSetupWalletErrorType = Error

// ==================== Action ====================

/**
 * Build wallet creation, USDC funding, and agent HBAR funding in order.
 * @example buildSetupWallet(client, parameters)
 */
export function buildSetupWallet(
  client: VaneClient,
  parameters: BuildSetupWalletParameters,
): BuildSetupWalletReturnType {
  const { owner, agent, amountUsdc, valueWeibar } = parameters
  return [
    { kind: 'call', call: buildCreateWallet(client, parameters) },
    {
      kind: 'afterCreation',
      action: 'transferUsdc',
      resolve: (receipt) => {
        const recipient = resolveCreation(
          client.deployment,
          receipt,
          owner,
          agent,
          'wallet',
        )
        return buildTransferUsdc(client, { recipient, amountUsdc })
      },
    },
    {
      kind: 'call',
      call: buildTransferHbar(client, { recipient: agent, valueWeibar }),
    },
  ]
}
