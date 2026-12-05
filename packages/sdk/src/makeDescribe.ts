import {
  type Abi,
  decodeFunctionData,
  encodeFunctionData,
  zeroAddress,
} from 'viem'

import { abis } from './constants/abis.js'
import { agentIdentityRegistry } from './constants/agentIdentity.js'
import { type Action } from './constants/gasLimits.js'
import { hederaTestnet, vaneLocal } from './constants/networks.js'
import { units } from './constants/units.js'
import { describeAgentIdentity } from './describeAgentIdentity.js'
import {
  type makeTargets,
  type Target,
  type TargetContext,
} from './makeTargets.js'
import { type Call } from './types.js'

const { bpsToPercent, formatHbar, formatPrice, formatUsdc } = units

const actionTargets = {
  buyCover: 'wallet',
  postPrice: 'vault',
  pauseOffer: 'vault',
  setSalesPaused: 'vault',
  createWallet: 'factory',
  createVault: 'market',
  setLimits: 'wallet',
  setCoverCaps: 'wallet',
  clearCoverCaps: 'wallet',
  setAgent: 'wallet',
  setPricer: 'vault',
  setRiskLimits: 'vault',
  settleBatch: 'market',
  settlePosition: 'market',
  claimPayout: 'vault',
  withdraw: 'wallet',
  withdrawUnlocked: 'vault',
  transfer: 'usdc',
  reportPrice: 'feed',
} satisfies Record<
  | Exclude<
      Action,
      | 'transferHbar'
      | 'transferUsdc'
      | 'registerAgentIdentity'
      | 'updateAgentIdentity'
    >
  | 'transfer',
  Target
>

const actionAbi = [
  ...abis.wallet,
  ...abis.vault,
  ...abis.factory,
  ...abis.market,
  ...abis.feed,
  ...abis.usdc,
] as const
const usdc = (amount: bigint) => `${formatUsdc(amount)} USDC`
const price = (amount: bigint) =>
  `${formatPrice(amount)} USDC per million output tokens`
const percent = (bps: number) => `${bpsToPercent(BigInt(bps))}%`

function expiry(value: bigint): string {
  if (value <= 8_640_000_000_000n)
    return new Date(Number(value) * 1_000).toISOString()
  return `Unix second ${value}`
}

function limitsText(limits: {
  epochPremiumBudget: bigint
  agentAllowance: bigint
  maxPremiumRateBps: number
  defaultCoverUnits: bigint
}) {
  return `Wallet budget ${usdc(limits.epochPremiumBudget)} per epoch, agent allowance ${usdc(limits.agentAllowance)} per epoch, agent maximum ${percent(limits.maxPremiumRateBps)} of maximum payout per order, default cap ${limits.defaultCoverUnits} units per model per epoch`
}

function capsText(caps: readonly { feed: string; units: bigint }[]) {
  return caps.map(({ feed, units }) => `${feed}: ${units} units`).join(', ')
}

type Description =
  | { summary: string; action: Action }
  | { summary: null; reason: 'unrecognized' }
const unrecognized = { summary: null, reason: 'unrecognized' } as const

/** Describe a supported call, or give the sign page a reason to refuse it. */
export function makeDescribe(
  targets: ReturnType<typeof makeTargets>,
  chainId: number,
): (call: Call, request?: TargetContext['request']) => Promise<Description> {
  const isLocal = chainId === vaneLocal.id
  const { symbol: gasSymbol } = (isLocal ? vaneLocal : hederaTestnet)
    .nativeCurrency
  return async function describe(
    call: Call,
    request?: TargetContext['request'],
  ): Promise<Description> {
    if (call.to.toLowerCase() === agentIdentityRegistry.toLowerCase())
      return describeAgentIdentity(call, chainId, request) ?? unrecognized

    if (
      call.data === '0x' &&
      call.value > 0n &&
      (isLocal || call.value % units.weibarsPerTinybar === 0n)
    ) {
      if (
        !(await targets.isKnownTarget(
          call.to,
          request ? { call, request } : undefined,
        ))
      )
        return unrecognized
      return {
        action: 'transferHbar',
        summary: `Send ${formatHbar(call.value)} ${gasSymbol} to ${call.to}.`,
      }
    }
    if (call.value !== 0n) return unrecognized
    try {
      const decoded = decodeFunctionData({ abi: actionAbi, data: call.data })
      const { functionName: name, args } = decoded
      if (!Object.hasOwn(actionTargets, name)) return unrecognized
      const target = await targets.target(call.to)
      if (
        !target ||
        target !== actionTargets[name as keyof typeof actionTargets]
      )
        return unrecognized
      const canonical = encodeFunctionData({
        abi: abis[target] as Abi,
        functionName: name,
        args,
      })
      if (canonical.toLowerCase() !== call.data.toLowerCase())
        return unrecognized
      switch (name) {
        case 'createWallet':
          return {
            action: name,
            summary: `Create your Vane wallet. ${args[0] === zeroAddress ? 'Agent access disabled' : `Agent ${args[0]} expires at ${expiry(args[1])}`}. ${limitsText(args[2])}.${args[3].length ? ` Explicit caps: ${capsText(args[3])}.` : ''}`,
          }
        case 'createVault':
          return {
            action: name,
            summary: `Create your Vane vault. ${args[0] === zeroAddress ? 'Pricer access disabled' : `Pricer ${args[0]} expires at ${expiry(args[1])}`}.`,
          }
        case 'buyCover':
          return {
            action: name,
            summary: `Buy cover from wallet ${call.to}. Maximum total premium ${usdc(args[0].reduce((sum, order) => sum + order.maxPremium, 0n))}. ${args[0]
              .map(
                (order) =>
                  `${order.units} units on feed ${order.index} from vault ${order.vault}, epoch ${order.epoch}, strike ${price(order.strike)}, ceiling ${price(order.ceiling)}, maximum premium ${usdc(order.maxPremium)}.`,
              )
              .join(' ')}`,
          }
        case 'postPrice':
          return {
            action: name,
            summary: `Post an offer from vault ${call.to} for feed ${args[1]} in epoch ${args[0]} at ${price(args[4])}, strike ${price(args[2])}, ceiling ${price(args[3])}, expiring at ${expiry(args[5])}.`,
          }
        case 'pauseOffer':
          return {
            action: name,
            summary: `Pause the offer from vault ${call.to} for feed ${args[1]} in epoch ${args[0]} with strike ${price(args[2])} and ceiling ${price(args[3])}.`,
          }
        case 'setSalesPaused':
          return {
            action: name,
            summary: `${args[0] ? 'Pause' : 'Resume'} new sales for vault ${call.to}.`,
          }
        case 'setLimits':
          return {
            action: name,
            summary: `Update wallet ${call.to}. ${limitsText(args[0])}.`,
          }
        case 'setCoverCaps':
          return {
            action: name,
            summary: `Set per-epoch caps on wallet ${call.to}: ${capsText(args[0])}.`,
          }
        case 'clearCoverCaps':
          return {
            action: name,
            summary: `Restore the default cap on wallet ${call.to} for ${args[0].join(', ')}.`,
          }
        case 'setAgent':
        case 'setPricer': {
          const role = name === 'setAgent' ? 'agent' : 'pricer'
          return {
            action: name,
            summary:
              args[0] === zeroAddress
                ? `Revoke the ${role} on ${call.to}.`
                : `Authorize ${role} ${args[0]} on ${call.to} until ${expiry(args[1])}.`,
          }
        }
        case 'setRiskLimits':
          return {
            action: name,
            summary: `Set risk limits on vault ${call.to} for feed ${args[0]}: maximum exposure ${usdc(args[1].maxExposure)}, minimum premium rate ${percent(args[1].minPremiumRateBps)}, maximum index move ${percent(args[1].maxIndexMoveBps)}.`,
          }
        case 'settleBatch':
          return {
            action: name,
            summary: `Process up to ${args[2]} settlement slots for vault ${args[0]} in epoch ${args[1]}.`,
          }
        case 'settlePosition':
          return { action: name, summary: `Settle cover position ${args[0]}.` }
        case 'claimPayout':
          return {
            action: name,
            summary: `Retry payment from vault ${call.to} to beneficiary ${args[0]}.`,
          }
        case 'withdraw':
          return {
            action: name,
            summary: `Withdraw ${usdc(args[0])} from wallet ${call.to} to its owner.`,
          }
        case 'withdrawUnlocked':
          return {
            action: name,
            summary: `Withdraw ${usdc(args[0])} in unlocked capital from vault ${call.to} to its owner.`,
          }
        case 'transfer':
          return {
            action: 'transferUsdc',
            summary: `Send ${usdc(args[1])} to ${args[0]}.`,
          }
        case 'reportPrice':
          return {
            action: name,
            summary: `Report ${price(args[0])} to feed ${call.to}.`,
          }
        default:
          return unrecognized
      }
    } catch {
      return unrecognized
    }
  }
}
