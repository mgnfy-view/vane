import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { type Call, VaneError } from '@vane/sdk'

import { buildApproval } from '../buildApproval.js'
import { type Runtime } from '../createRuntime.js'
import { readManagedContract } from '../readManagedContract.js'
import { registerTool } from '../registerTool.js'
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
export function registerOwnerTools(server: McpServer, runtime: Runtime): void {
  if (!runtime.approval) return
  if (runtime.role === 'buyer') registerWalletApprovals(server, runtime)
  if (runtime.role === 'underwriter') registerVaultApprovals(server, runtime)
}

function registerWalletApprovals(server: McpServer, runtime: Runtime) {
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
    access: 'approval',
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
    access: 'approval',
    run: async ({ amountUsdc }) => {
      const { wallet } = await readManagedContract(runtime, 'wallet')
      return buildApproval(runtime, 'Fund policy wallet', [
        sdk.build.transferUsdc({ recipient: wallet, amountUsdc }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'withdraw_wallet',
    description: 'Ask the owner to withdraw USDC from their policy wallet.',
    schema: z.strictObject({ amountUsdc }),
    access: 'approval',
    run: async ({ amountUsdc }) => {
      const { wallet } = await readManagedContract(runtime, 'wallet')
      return buildApproval(runtime, 'Withdraw from policy wallet', [
        sdk.build.withdraw({ wallet, amountUsdc }),
      ])
    },
  })
  registerWalletPolicyApprovals(server, runtime)
}

function registerWalletPolicyApprovals(server: McpServer, runtime: Runtime) {
  const { sdk, signer } = runtime
  if (!signer) return
  registerTool(server, runtime, {
    name: 'set_limits',
    description:
      'Ask the owner to approve new wallet-wide spending and cover limits.',
    schema: z.strictObject({ limits }),
    access: 'approval',
    run: async ({ limits }) => {
      const { wallet } = await readManagedContract(runtime, 'wallet')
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
    access: 'approval',
    run: async ({ caps }) => {
      const { wallet } = await readManagedContract(runtime, 'wallet')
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
    access: 'approval',
    run: async ({ feeds }) => {
      const { wallet } = await readManagedContract(runtime, 'wallet')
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
    access: 'approval',
    run: async ({ expirySec }) => {
      const { wallet } = await readManagedContract(runtime, 'wallet')
      return buildApproval(runtime, 'Authorize buyer agent', [
        sdk.build.setAgent({ wallet, agent: signer, expirySec }),
      ])
    },
  })
}

function registerVaultApprovals(server: McpServer, runtime: Runtime) {
  const { sdk, signer } = runtime
  if (!signer) return
  registerTool(server, runtime, {
    name: 'create_vault',
    description:
      'Ask the underwriter to create their vault and authorize the configured pricer.',
    schema: z.strictObject({ expirySec: timestamp, valueWeibar }),
    access: 'approval',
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
    access: 'approval',
    run: async ({ amountUsdc }) => {
      const { vault } = await readManagedContract(runtime, 'vault')
      return buildApproval(runtime, 'Fund underwriting vault', [
        sdk.build.transferUsdc({ recipient: vault, amountUsdc }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'withdraw_unlocked',
    description:
      'Ask the owner to withdraw unlocked vault capital during the capital window.',
    schema: z.strictObject({ amountUsdc }),
    access: 'approval',
    run: async ({ amountUsdc }) => {
      const { vault } = await readManagedContract(runtime, 'vault')
      return buildApproval(runtime, 'Withdraw unlocked vault capital', [
        sdk.build.withdrawUnlocked({ vault, amountUsdc }),
      ])
    },
  })
  registerVaultPolicyApprovals(server, runtime)
}

function registerVaultPolicyApprovals(server: McpServer, runtime: Runtime) {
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
    access: 'approval',
    run: async ({ models }) => {
      const { vault } = await readManagedContract(runtime, 'vault')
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
    access: 'approval',
    run: async ({ expirySec }) => {
      const { vault } = await readManagedContract(runtime, 'vault')
      return buildApproval(runtime, 'Authorize vault pricer', [
        sdk.build.setPricer({ vault, pricer: signer, expirySec }),
      ])
    },
  })
  registerTool(server, runtime, {
    name: 'resume_sales',
    description: 'Ask the vault owner to resume new sales after a pause.',
    schema: z.strictObject({}),
    access: 'approval',
    run: async () => {
      const { vault } = await readManagedContract(runtime, 'vault')
      return buildApproval(runtime, 'Resume vault sales', [
        sdk.build.setSalesPaused({ vault, isPaused: false }),
      ])
    },
  })
}

function proposeSetup(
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
    calls.push(sdk.build.transferHbar({ recipient: signer, valueWeibar }))
  return buildApproval(runtime, label, calls)
}
