import { type Address, type Hex, type TransactionReceipt } from 'viem'

// ==================== Types ====================

/** Unsigned transaction fields carried in a sign request. */
export type Call = {
  /** EVM transaction recipient. */
  readonly to: Address
  /** Hex-encoded calldata. */
  readonly data: Hex
  /** HBAR value in relay weibars. */
  readonly value: bigint
  /** Maximum EVM gas units. */
  readonly gas: bigint
}

/** On-chain purchase order. */
export type Order = {
  /** Underwriter vault. */
  readonly vault: Address
  /** Model price feed. */
  readonly index: Address
  /** Zero-based sale epoch. */
  readonly epoch: bigint
  /** Strike in USDC base units per cover unit. */
  readonly strike: bigint
  /** Ceiling in USDC base units per cover unit. */
  readonly ceiling: bigint
  /** Whole units of one million output tokens. */
  readonly units: bigint
  /** Maximum total premium in USDC base units. */
  readonly maxPremium: bigint
}

/** Policy wallet limits. */
export type Limits = {
  /** Wallet-wide premium budget in USDC base units per epoch. */
  readonly epochPremiumBudget: bigint
  /** Agent premium allowance in USDC base units per epoch. */
  readonly agentAllowance: bigint
  /** Maximum agent premium as basis points of payout. */
  readonly maxPremiumRateBps: bigint
  /** Default whole cover units per feed per epoch. */
  readonly defaultCoverUnits: bigint
}

/** Per-model vault risk limits. */
export type RiskLimits = {
  /** Maximum locked payout in USDC base units. */
  readonly maxExposure: bigint
  /** Minimum premium as basis points of payout. */
  readonly minPremiumRateBps: bigint
  /** Maximum index move in basis points. */
  readonly maxIndexMoveBps: bigint
}

/** Explicit per-model policy wallet cap. */
export type CoverCap = {
  /** Model price feed. */
  readonly feed: Address
  /** Whole cover units allowed per epoch. */
  readonly units: bigint
}

/** Unsigned transaction bound to a Hedera EVM chain. */
export type UnsignedCall = Call & {
  /** Builder settings retained when a prepared call is estimated again before signing. */
  readonly gasPolicy?: { readonly floor: bigint; readonly fallback: bigint }

  /** EVM chain ID. */
  readonly chainId: number
}

/** An ordered setup transaction or a transaction bound to a confirmed creation receipt. */
export type SetupStep =
  | {
      /** Call available before creation. */
      readonly kind: 'call'
      /** Unsigned transaction. */
      readonly call: UnsignedCall
    }
  | {
      /** Call available after creation. */
      readonly kind: 'afterCreation'
      /** Action built by the resolver. */
      readonly action: 'setRiskLimits' | 'transferUsdc'
      /** Resolve the target from the successful creation receipt. */
      readonly resolve: (receipt: TransactionReceipt) => UnsignedCall
    }
