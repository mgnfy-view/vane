import { getAddress, isAddress, zeroAddress } from 'viem'
import { z } from 'zod'

/** A nonzero checksummed EVM address. */
export const address = z
  .string()
  .refine((value) => isAddress(value) && value !== zeroAddress)
  .transform((value) => getAddress(value))

/** A decimal uint256, encoded as a string on the MCP wire. */
export const uint = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,77})$/)
  .transform(BigInt)
  .refine((value) => value < 2n ** 256n)

/** A decimal uint128. Token amounts use USDC base units unless specified. */
export const uint128 = uint.refine((value) => value < 2n ** 128n)

/** An exclusive Unix expiry or other unsigned 64-bit seconds timestamp. */
export const timestamp = uint.refine((value) => value < 2n ** 64n)

/** A single exact offer key and requested whole cover size. */
export const order = z.strictObject({
  vault: address,
  index: address.describe('Model feed address'),
  epoch: uint,
  strike: uint128.describe('USDC base units per million output tokens'),
  ceiling: uint128.describe('USDC base units per million output tokens'),
  units: uint128
    .refine((value) => value > 0n)
    .describe('Whole millions of output tokens'),
  maxPremium: uint.describe(
    'Maximum total premium for this order in USDC base units',
  ),
})

/** Wallet limits matching the on-chain policy. */
export const limits = z.strictObject({
  epochPremiumBudget: uint128,
  agentAllowance: uint128,
  maxPremiumRateBps: uint.refine((value) => value <= 10_000n),
  defaultCoverUnits: uint128,
})

/** Model-specific underwriting limits matching the on-chain policy. */
export const riskLimits = z.strictObject({
  maxExposure: uint128,
  minPremiumRateBps: uint.refine((value) => value <= 10_000n),
  maxIndexMoveBps: uint.refine((value) => value < 2n ** 32n),
})

/** A single explicitly configured per-model cover cap. */
export const coverCap = z.strictObject({ feed: address, units: uint128 })

/** Agent-authored reasoning that can be published in the public audit trail. */
export const summary = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .describe('Short rationale safe to publish permanently on Hedera')
