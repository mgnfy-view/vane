import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  type Hex,
  parseAbiItem,
} from 'viem'

import { abis } from './constants/abis.js'
import { units } from './constants/units.js'
import { VaneError } from './errors/VaneError.js'

const { formatUsdc } = units

const errorAbi = [
  ...Object.values(abis)
    .flatMap((abi) => [...abi] as readonly (typeof abi)[number][])
    .filter((item) => item.type === 'error'),
  parseAbiItem(
    'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  ),
]

const sentences: Record<string, string> = {
  INSUFFICIENT_PAYER_BALANCE:
    'The payer has insufficient HBAR for the transaction value and fee.',
  CONTRACT_REVERT_EXECUTED: 'The contract reverted without a decoded reason.',
  INSUFFICIENT_GAS: 'The transaction gas limit is too low for this operation.',
  OwnableInvalidOwner: 'Choose a valid owner address.',
  OwnableUnauthorizedAccount: 'Only the owner can do that.',
  ReentrancyGuardReentrantCall: 'A call back into this contract was blocked.',
  SafeCastOverflowedUintDowncast: 'A value is too large for the contract.',
  SafeERC20FailedOperation:
    'The USDC operation failed. Check balance and token association.',
  ERC20InsufficientBalance: 'The account does not hold enough USDC.',
  FailedDeployment: 'The policy wallet could not be deployed.',
  InsufficientBalance:
    'The contract has insufficient native balance for deployment.',
  Hedera__TokenAssociationFailed:
    'Hedera could not associate the contract with USDC.',
  VaneMarket__CoverPeriodNotEnded:
    'This position can settle after its cover period ends.',
  VaneMarket__EmptyBatch: 'Provide at least one order or settlement slot.',
  VaneMarket__FeedAlreadyExists: 'This feed is already registered.',
  VaneMarket__InvalidConfiguration:
    'The token or epoch configuration is invalid.',
  VaneMarket__InvalidFeed: 'The feed address or quote token is invalid.',
  VaneMarket__PremiumLimitExceeded:
    'The quoted premium exceeds the order limit.',
  VaneMarket__UnknownFeed: 'This feed is absent from the registry.',
  VaneMarket__UnknownVault: 'This vault is absent from the registry.',
  VaneMarket__VaultAlreadyExists: 'This account already has a vault.',
  VaneVault__InsufficientCapacity:
    'The vault has insufficient available collateral or exposure for this action.',
  VaneVault__InvalidConfiguration: 'The vault settings are invalid.',
  VaneVault__InvalidOffer:
    'The offer terms or units are invalid, or the offer is inactive.',
  VaneVault__InvalidPhase:
    'The current epoch phase does not allow this action.',
  VaneVault__InvalidPricerExpiry: 'Choose a future expiry for the pricer.',
  VaneVault__InvalidSettlement:
    'The payout exceeds the reserved collateral for this position.',
  VaneVault__OfferLimitReached:
    'The vault has reached its offer limit for this epoch.',
  VaneVault__PremiumRateTooLow:
    "The offered premium falls below the owner's minimum rate.",
  VaneVault__PricerExpired: 'The pricer authorization has expired.',
  VaneVault__SalesPaused: 'This vault has paused new sales.',
  VaneVault__StaleOffer:
    'The quote has expired or the feed has moved beyond its allowed range.',
  VaneVault__Unauthorized:
    'This account lacks the vault role required for the action.',
  VaneVault__UnregisteredFeed: 'This feed is unavailable for new sales.',
  VaneWallet__AgentAllowanceExceeded:
    "The purchase would exceed the agent's epoch allowance.",
  VaneWallet__AgentExpired: 'The agent authorization has expired.',
  VaneWallet__BudgetExceeded:
    "The purchase would exceed the wallet's epoch budget.",
  VaneWallet__EmptyBatch: 'Provide at least one order to buy cover.',
  VaneWallet__EpochMismatch:
    'All orders in this purchase must use the same epoch.',
  VaneWallet__InvalidAgentExpiry: 'Choose a future expiry for the agent.',
  VaneWallet__InvalidInitialization:
    'The wallet cannot be initialized with these settings.',
  VaneWallet__InvalidPremiumRate:
    "The agent's maximum premium rate must be at most 100%.",
  VaneWallet__ModelCoverLimitExceeded:
    "The order would exceed this model's cover cap.",
  VaneWallet__PremiumRateExceeded:
    "This order exceeds the agent's per-order premium rate limit. The owner can submit it.",
  VaneWallet__Unauthorized:
    'Only the wallet owner or an authorized agent can perform this action.',
  VaneWalletFactory__WalletAlreadyExists:
    'This account already has a policy wallet.',
  VaneFeed__FutureTimestamp: 'The requested timestamp is in the future.',
  VaneFeed__InvalidInterval: 'The end of the interval must follow its start.',
  VaneFeed__InvalidMetadata: 'Provide a provider, model ID, and pricing URL.',
  VaneFeed__InvalidPrice: 'Report a nonzero price.',
  VaneFeed__InvalidQuoteToken: 'Provide a valid quote token.',
  VaneFeed__InvalidReporter: 'Provide a valid price reporter.',
  VaneFeed__TimestampAlreadyReported:
    'A price checkpoint already exists at this timestamp.',
  VaneFeed__TimestampBeforeFirstObservation:
    'The requested timestamp precedes the first price checkpoint.',
  VaneFeed__UnauthorizedReporter:
    'This account is not an authorized price reporter.',
  VaneLens__InvalidConfiguration:
    'The lens market and factory configuration is invalid.',
  VaneLens__UnknownVault: 'The lens could not find this registered vault.',
}

/** Snapshot context for adding quantities omitted by a contract revert. */
export type ExplainContext = {
  /** Wallet usage snapshot for the relevant epoch. */
  readonly wallet?: {
    /** Wallet EVM address. */
    readonly wallet: string
    /** Zero-based sale epoch for this snapshot. */
    readonly epoch: bigint
    /** Total wallet premiums paid this epoch in USDC base units. */
    readonly premium: bigint
    /** Agent premiums paid this epoch in USDC base units. */
    readonly agentPremium: bigint
    /** Wallet and agent premium limits. */
    readonly limits: {
      /** Shared premium budget for the epoch in USDC base units. */
      readonly epochPremiumBudget: bigint
      /** Agent-only premium allowance for the epoch in USDC base units. */
      readonly agentAllowance: bigint
    }
  }
  /** EVM address targeted by the failed action. */
  readonly address?: string
  /** Zero-based epoch of the failed action. */
  readonly epoch?: bigint
}

function decodeRevert(error: unknown) {
  const seen = new Set<object>()
  let relayStatus: string | undefined
  let current = error
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const data = 'data' in current ? current.data : undefined
    if (typeof data === 'string' && /^0x[\da-f]+$/i.test(data)) {
      try {
        return {
          // The pattern validates the 0x-prefixed error bytes.
          ...decodeErrorResult({ abi: errorAbi, data: data as Hex }),
        }
      } catch {
        // Providers sometimes put unrelated data in an outer error.
      }
    }
    const details = 'details' in current ? current.details : undefined
    const message = 'message' in current ? current.message : undefined
    for (const text of [details, message]) {
      if (typeof text !== 'string') continue
      const specific = text.match(
        /\b(INSUFFICIENT_GAS|INSUFFICIENT_PAYER_BALANCE)\b/,
      )?.[1]
      if (specific) relayStatus = specific
      else if (!relayStatus && /\bCONTRACT_REVERT_EXECUTED\b/.test(text))
        relayStatus = 'CONTRACT_REVERT_EXECUTED'
    }
    current = 'cause' in current ? current.cause : undefined
  }
  return relayStatus ? { errorName: relayStatus, args: [] } : undefined
}

/** Decoded failure code, a plain-language explanation, and ABI arguments. */
export type ExplainReturnType = {
  /** Stable failure code. */
  readonly code: string
  /** Human-readable description. */
  readonly sentence: string
  /** Decoded error arguments or provider metadata. */
  readonly data: unknown
}

/** Explain a contract or SDK error for the dashboard and MCP. */
export function explain(
  error: unknown,
  context: ExplainContext = {},
): ExplainReturnType {
  const result = explainFailure(error)
  return { ...result, sentence: withWalletUsage(result, context) }
}

function explainFailure(error: unknown): ExplainReturnType {
  if (error instanceof VaneError)
    return { code: error.code, sentence: error.shortMessage, data: error.data }

  const viemError =
    error instanceof BaseError
      ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
      : error
  const reverted =
    viemError instanceof ContractFunctionRevertedError ? viemError : undefined
  const decoded =
    reverted?.data ??
    decodeRevert(reverted?.raw ? { data: reverted.raw, cause: error } : error)
  const code = decoded?.errorName ?? (reverted ? 'reverted' : 'unknown')
  const args = decoded?.args ?? []
  let sentence =
    sentences[code] ??
    (code === 'Error' && typeof args[0] === 'string'
      ? args[0]
      : 'The Vane call could not be completed.')
  if (
    code === 'VaneMarket__PremiumLimitExceeded' &&
    typeof args[0] === 'bigint' &&
    typeof args[1] === 'bigint'
  ) {
    sentence = `The premium is ${formatUsdc(args[0])} USDC and the order allows up to ${formatUsdc(args[1])} USDC.`
  }
  if (code === 'VaneWallet__ModelCoverLimitExceeded' && args.length === 4) {
    sentence = `The model has ${args[1]} units used and ${args[2]} requested against a cap of ${args[3]} units.`
  }
  return { code, sentence, data: args }
}

function withWalletUsage(
  result: ExplainReturnType,
  context: ExplainContext,
): string {
  const { code, sentence } = result
  const { wallet, epoch, address } = context
  if (
    !wallet ||
    epoch !== wallet.epoch ||
    address?.toLowerCase() !== wallet.wallet.toLowerCase()
  )
    return sentence

  if (code === 'VaneWallet__AgentAllowanceExceeded') {
    return `${sentence} Agent allowance used: ${formatUsdc(wallet.agentPremium)} of ${formatUsdc(wallet.limits.agentAllowance)} USDC this epoch.`
  }
  if (code === 'VaneWallet__BudgetExceeded') {
    return `${sentence} Wallet budget used: ${formatUsdc(wallet.premium)} of ${formatUsdc(wallet.limits.epochPremiumBudget)} USDC this epoch.`
  }
  return sentence
}
