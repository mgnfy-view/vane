import { z } from 'zod'

import { type Call, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import {
  buildDelegateGasApproval,
  buildUsdcFundingApproval,
} from '../fundingApprovals.js'
import {
  readManagedVault,
  readManagedWallet,
  requireOwner,
} from '../managedContracts.js'
import { buildApproval } from '../ownerApprovals.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import {
  address,
  coverCap,
  limits,
  riskLimits,
  timestamp,
  uint,
} from '../schemas.js'

const amountUsdc = uint
  .refine((value) => value > 0n)
  .describe('USDC base units')
const valueWeibar = uint
  .describe('Optional funding for the delegate in relay weibars')
  .optional()

/** Register the owner proposals relevant to the configured agent role. */
export function registerOwnerTools(server: ToolServer, runtime: Runtime): void {
  const { signer } = runtime
  if (
    !runtime.approval ||
    !runtime.owner ||
    !signer ||
    runtime.role === 'readonly'
  )
    return
  registerTool(server, runtime, {
    name: 'fund_delegate_gas',
    description:
      'Request an owner approval to top up this connection’s active buyer agent or vault pricer with native gas. Use a positive decimal string in wei on Anvil or whole tinybars expressed in weibars on Testnet.',
    schema: z.strictObject({ valueWeibar: uint.refine((value) => value > 0n) }),
    effect: 'read',
    run: ({ valueWeibar }) => buildDelegateGasApproval(runtime, valueWeibar),
  })
  if (runtime.role === 'buyer') registerWalletApprovals(server, runtime)
  if (runtime.role === 'underwriter') registerVaultApprovals(server, runtime)
}

function registerWalletApprovals(server: ToolServer, runtime: Runtime) {
  const { sdk, signer } = runtime
  if (!signer) return
  registerTool(server, runtime, {
    name: 'setup_wallet',
    description:
      'Ask the owner to create their policy wallet with the configured buyer agent, budget, allowances and optional model caps.',
    schema: z.strictObject({
      limits,
      expirySec: timestamp,
      caps: z.array(coverCap).max(16).optional(),
      valueWeibar,
    }),
    effect: 'read',
    run: ({ valueWeibar, caps, ...config }) =>
      proposeSetup(
        runtime,
        'Create policy wallet',
        sdk.build.createWallet({
          ...config,
          agent: signer,
          ...(caps ? { caps } : {}),
        }),
        valueWeibar,
      ),
  })
  registerTool(server, runtime, {
    name: 'fund_wallet',
    description: 'Ask the owner to send USDC into their policy wallet.',
    schema: z.strictObject({ amountUsdc }),
    effect: 'read',
    run: async ({ amountUsdc }) => {
      const { wallet } = await readManagedWallet(runtime)
      return buildUsdcFundingApproval(runtime, wallet, amountUsdc)
    },
  })
  registerTool(server, runtime, {
    name: 'withdraw_wallet',
    description: 'Ask the owner to withdraw USDC from their policy wallet.',
    schema: z.strictObject({ amountUsdc }),
    effect: 'read',
    run: async ({ amountUsdc }) => {
      const { wallet } = await readManagedWallet(runtime)
      return buildApproval(runtime, 'Withdraw from policy wallet', [
        sdk.build.withdraw({ wallet, amountUsdc }),
      ])
    },
  })
  registerWalletPolicyApprovals(server, runtime)
}

function registerWalletPolicyApprovals(server: ToolServer, runtime: Runtime) {
  const { sdk, signer } = runtime
  if (!signer) return
  registerTool(server, runtime, {
    name: 'set_limits',
    description:
      'Ask the owner to approve new wallet-wide spending and cover limits.',
    schema: z.strictObject({ limits }),
    effect: 'read',
    run: async ({ limits }) => {
      const { wallet } = await readManagedWallet(runtime)
      return buildApproval(runtime, 'Change policy wallet limits', [
        sdk.build.setLimits({ wallet, limits }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'set_cover_caps',
    description:
      'Ask the owner to set explicit cover caps for these model feeds.',
    schema: z.strictObject({ caps: z.array(coverCap).min(1).max(16) }),
    effect: 'read',
    run: async ({ caps }) => {
      const { wallet } = await readManagedWallet(runtime)
      return buildApproval(runtime, 'Set model cover caps', [
        sdk.build.setCoverCaps({ wallet, caps }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'clear_cover_caps',
    description:
      'Ask the owner to let these model feeds fall back to the wallet default cover cap.',
    schema: z.strictObject({ feeds: z.array(address).min(1).max(16) }),
    effect: 'read',
    run: async ({ feeds }) => {
      const { wallet } = await readManagedWallet(runtime)
      return buildApproval(runtime, 'Clear model cover caps', [
        sdk.build.clearCoverCaps({ wallet, feeds }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'assign_agent',
    description:
      'Ask the owner to authorize the configured buyer agent until the given Unix timestamp.',
    schema: z.strictObject({ expirySec: timestamp }),
    effect: 'read',
    run: async ({ expirySec }) => {
      const { wallet } = await readManagedWallet(runtime)
      return buildApproval(runtime, 'Authorize buyer agent', [
        sdk.build.setAgent({ wallet, agent: signer, expirySec }),
      ])
    },
  })
}

function registerVaultApprovals(server: ToolServer, runtime: Runtime) {
  const { sdk, signer } = runtime
  if (!signer) return
  registerTool(server, runtime, {
    name: 'create_vault',
    description:
      'Ask the underwriter to create their vault and authorize the configured pricer.',
    schema: z.strictObject({ expirySec: timestamp, valueWeibar }),
    effect: 'read',
    run: ({ expirySec, valueWeibar }) =>
      proposeSetup(
        runtime,
        'Create underwriting vault',
        sdk.build.createVault({ pricer: signer, expirySec }),
        valueWeibar,
      ),
  })
  registerTool(server, runtime, {
    name: 'deposit_capital',
    description: 'Ask the owner to fund their vault with USDC.',
    schema: z.strictObject({ amountUsdc }),
    effect: 'read',
    run: async ({ amountUsdc }) => {
      const { vault } = await readManagedVault(runtime)
      return buildUsdcFundingApproval(runtime, vault, amountUsdc)
    },
  })
  registerTool(server, runtime, {
    name: 'withdraw_unlocked',
    description:
      'Ask the owner to withdraw USDC above the vault’s locked exposure and deferred payouts. Available in any phase.',
    schema: z.strictObject({ amountUsdc }),
    effect: 'read',
    run: async ({ amountUsdc }) => {
      const { vault } = await readManagedVault(runtime)
      return buildApproval(runtime, 'Withdraw unlocked vault capital', [
        sdk.build.withdrawUnlocked({ vault, amountUsdc }),
      ])
    },
  })
  registerVaultPolicyApprovals(server, runtime)
}

function registerVaultPolicyApprovals(server: ToolServer, runtime: Runtime) {
  const { sdk, signer } = runtime
  if (!signer) return
  registerTool(server, runtime, {
    name: 'set_risk_limits',
    description:
      'Ask the owner to set risk limits for up to eight model feeds.',
    schema: z.strictObject({
      models: z
        .array(z.strictObject({ feed: address, limits: riskLimits }))
        .min(1)
        .max(8),
    }),
    effect: 'read',
    run: async ({ models }) => {
      const { vault } = await readManagedVault(runtime)
      return buildApproval(
        runtime,
        'Set vault risk limits',
        models.map((model) => sdk.build.setRiskLimits({ vault, ...model })),
      )
    },
  })
  registerTool(server, runtime, {
    name: 'assign_pricer',
    description:
      'Ask the vault owner to authorize the configured pricer until the given Unix timestamp.',
    schema: z.strictObject({ expirySec: timestamp }),
    effect: 'read',
    run: async ({ expirySec }) => {
      const { vault } = await readManagedVault(runtime)
      return buildApproval(runtime, 'Authorize vault pricer', [
        sdk.build.setPricer({ vault, pricer: signer, expirySec }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'resume_sales',
    description: 'Ask the vault owner to resume new sales after a pause.',
    schema: z.strictObject({}),
    effect: 'read',
    run: async () => {
      const { vault } = await readManagedVault(runtime)
      return buildApproval(runtime, 'Resume vault sales', [
        sdk.build.setSalesPaused({ vault, isPaused: false }),
      ])
    },
  })
}

async function proposeSetup(
  runtime: Runtime,
  label: string,
  create: Call,
  valueWeibar: bigint | undefined,
) {
  const { sdk, signer } = runtime
  if (!signer)
    throw new VaneError('Configure a delegated signer first.', {
      code: 'missingSigner',
    })
  const calls = [create]
  if (valueWeibar)
    calls.push(
      await sdk.build.transferHbar({
        sender: requireOwner(runtime.owner),
        recipient: signer,
        valueWeibar,
      }),
    )
  return buildApproval(runtime, label, calls)
}
