import { type Address, encodeFunctionData } from 'viem'

import { abis } from '../../constants/abis.js'
import { maxFeedsPerAction, maxOrders } from '../../constants/gasLimits.js'
import { type VaneClient } from '../../createVaneClient.js'
import {
  type CoverCap,
  type Limits,
  type Order,
  type SetupStep,
  type UnsignedCall,
} from '../../types.js'
import { buildCall, estimateCallGas } from '../../utils/buildCall.js'
import { resolveCreation } from '../../utils/resolveCreation.js'
import { assertCount, toSmallUint } from '../../utils/validateInput.js'
import { buildTransferHbar, buildTransferUsdc } from './transfers.js'

/** Inputs for buildCreateWallet. */
export type BuildCreateWalletParameters = {
  /** Buyer agent EVM address. */
  readonly agent: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
  /** New contract limits. */
  readonly limits: Limits
  /** Explicit feed cover caps. */
  readonly caps?: readonly CoverCap[]
}

/** Encoded call and its gas limit. */
export type BuildCreateWalletReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildCreateWalletErrorType = Error

/**
 * Build a nonpayable policy wallet creation.
 * @example buildCreateWallet(client, parameters)
 */
export function buildCreateWallet(
  client: VaneClient,
  parameters: BuildCreateWalletParameters,
): BuildCreateWalletReturnType {
  const { agent, expirySec, limits, caps = [] } = parameters

  assertCount(caps.length, 0, maxFeedsPerAction, 'Cover caps')
  return buildCall(
    client,
    'createWallet',
    client.deployment.factory,
    encodeFunctionData({
      abi: abis.factory,
      functionName: 'createWallet',
      args: [agent, expirySec, encodeWalletLimits(limits), caps],
    }),
    60_000n * BigInt(caps.length),
  )
}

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

/**
 * Build wallet creation, USDC funding, and agent HBAR funding in order.
 * @example buildSetupWallet(client, parameters)
 */
export async function buildSetupWallet(
  client: VaneClient,
  parameters: BuildSetupWalletParameters,
): Promise<BuildSetupWalletReturnType> {
  const { owner, agent, amountUsdc, valueWeibar } = parameters
  const create = buildCreateWallet(client, parameters)
  const { gas } = await estimateCallGas(client, { sender: owner, call: create })
  return [
    { kind: 'call', call: { ...create, gas } },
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
      call: await buildTransferHbar(client, {
        sender: owner,
        recipient: agent,
        valueWeibar,
      }),
    },
  ]
}

/** Inputs for buildSetAgent. */
export type BuildSetAgentParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Buyer agent EVM address. */
  readonly agent: Address
  /** Expiry as Unix seconds. */
  readonly expirySec: bigint
}

/** Encoded call and its gas limit. */
export type BuildSetAgentReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetAgentErrorType = Error

/**
 * Build an update to the wallet buyer agent.
 * @example buildSetAgent(client, parameters)
 */
export function buildSetAgent(
  client: VaneClient,
  parameters: BuildSetAgentParameters,
): BuildSetAgentReturnType {
  const { wallet, agent, expirySec } = parameters

  return buildCall(
    client,
    'setAgent',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'setAgent',
      args: [agent, expirySec],
    }),
  )
}

/** Inputs for buildSetLimits. */
export type BuildSetLimitsParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** New contract limits. */
  readonly limits: Limits
}

/** Encoded call and its gas limit. */
export type BuildSetLimitsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetLimitsErrorType = Error

/**
 * Build a wallet-wide limits update.
 * @example buildSetLimits(client, parameters)
 */
export function buildSetLimits(
  client: VaneClient,
  parameters: BuildSetLimitsParameters,
): BuildSetLimitsReturnType {
  const { wallet, limits } = parameters

  return buildCall(
    client,
    'setLimits',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'setLimits',
      args: [encodeWalletLimits(limits)],
    }),
  )
}

/** Inputs for buildSetCoverCaps. */
export type BuildSetCoverCapsParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Explicit feed cover caps. */
  readonly caps: readonly CoverCap[]
}

/** Encoded call and its gas limit. */
export type BuildSetCoverCapsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildSetCoverCapsErrorType = Error

/**
 * Build per-feed wallet cap overrides.
 * @example buildSetCoverCaps(client, parameters)
 */
export function buildSetCoverCaps(
  client: VaneClient,
  parameters: BuildSetCoverCapsParameters,
): BuildSetCoverCapsReturnType {
  const { wallet, caps } = parameters

  assertCount(caps.length, 1, maxFeedsPerAction, 'Cover caps')
  return buildCall(
    client,
    'setCoverCaps',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'setCoverCaps',
      args: [caps],
    }),
    60_000n * BigInt(caps.length),
  )
}

/** Inputs for buildClearCoverCaps. */
export type BuildClearCoverCapsParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Feed addresses whose caps should be cleared. */
  readonly feeds: readonly Address[]
}

/** Encoded call and its gas limit. */
export type BuildClearCoverCapsReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildClearCoverCapsErrorType = Error

/**
 * Build removal of per-feed wallet cap overrides.
 * @example buildClearCoverCaps(client, parameters)
 */
export function buildClearCoverCaps(
  client: VaneClient,
  parameters: BuildClearCoverCapsParameters,
): BuildClearCoverCapsReturnType {
  const { wallet, feeds } = parameters

  assertCount(feeds.length, 1, maxFeedsPerAction, 'Feeds')
  return buildCall(
    client,
    'clearCoverCaps',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'clearCoverCaps',
      args: [feeds],
    }),
    30_000n * BigInt(feeds.length),
  )
}

/** Inputs for buildBuyCover. */
export type BuildBuyCoverParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Orders for one wallet and epoch. */
  readonly orders: readonly Order[]
}

/** Encoded call and its gas limit. */
export type BuildBuyCoverReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildBuyCoverErrorType = Error

/**
 * Build a policy wallet cover purchase.
 * @example buildBuyCover(client, parameters)
 */
export function buildBuyCover(
  client: VaneClient,
  parameters: BuildBuyCoverParameters,
): BuildBuyCoverReturnType {
  const { wallet, orders } = parameters

  assertCount(orders.length, 1, maxOrders, 'Orders')
  if (wallet.toLowerCase() === client.deployment.market.toLowerCase())
    throw new TypeError('Buy cover through a policy wallet')
  return buildCall(
    client,
    'buyCover',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'buyCover',
      args: [orders],
    }),
    300_000n * BigInt(orders.length),
  )
}

/** Inputs for buildWithdraw. */
export type BuildWithdrawParameters = {
  /** Policy wallet address. */
  readonly wallet: Address
  /** Transfer or withdrawal in USDC base units. */
  readonly amountUsdc: bigint
}

/** Encoded call and its gas limit. */
export type BuildWithdrawReturnType = UnsignedCall

/** Encoding or invalid input failure. */
export type BuildWithdrawErrorType = Error

/**
 * Build a policy wallet withdrawal to its owner.
 * @example buildWithdraw(client, parameters)
 */
export function buildWithdraw(
  client: VaneClient,
  parameters: BuildWithdrawParameters,
): BuildWithdrawReturnType {
  const { wallet, amountUsdc } = parameters

  return buildCall(
    client,
    'withdraw',
    wallet,
    encodeFunctionData({
      abi: abis.wallet,
      functionName: 'withdraw',
      args: [amountUsdc],
    }),
  )
}

/** Convert only the uint16 premium rate at the viem ABI boundary. */
function encodeWalletLimits(
  limits: Limits,
): Omit<Limits, 'maxPremiumRateBps'> & { maxPremiumRateBps: number } {
  return {
    ...limits,
    maxPremiumRateBps: toSmallUint(limits.maxPremiumRateBps, 16),
  }
}
