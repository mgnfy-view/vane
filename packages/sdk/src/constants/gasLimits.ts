// ==================== Constants ====================

/** Default transaction gas limits in EVM gas units before input-dependent costs. */
export const defaultGas = {
  buyCover: 600_000n,
  postPrice: 550_000n,
  pauseOffer: 125_000n,
  setSalesPaused: 100_000n,
  createWallet: 3_500_000n,
  createVault: 3_500_000n,
  setLimits: 125_000n,
  setCoverCaps: 100_000n,
  clearCoverCaps: 100_000n,
  setAgent: 125_000n,
  setPricer: 125_000n,
  setRiskLimits: 180_000n,
  settleBatch: 250_000n,
  settlePosition: 450_000n,
  claimPayout: 250_000n,
  withdraw: 200_000n,
  withdrawUnlocked: 250_000n,
  transferUsdc: 200_000n,
  transferHbar: 30_000n,
  reportPrice: 250_000n,
  registerAgentIdentity: 250_000n,
  updateAgentIdentity: 150_000n,
} as const
/** A transaction builder with a gas schedule. */
export type Action = keyof typeof defaultGas
/** Replacement limits in EVM gas units by action. */
export type GasOverrides = Partial<Record<Action, bigint>>

/** Maximum orders per purchase. */
export const maxOrders = 16
/** Maximum entries per feed configuration action. */
export const maxFeedsPerAction = 32
/** Maximum position slots per settlement call. */
export const maxSettlementBatch = 16n
