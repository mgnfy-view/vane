import { type Limits } from '../types.js'
import { toSmallUint } from './toSmallUint.js'

/** Convert only the uint16 premium rate at the viem ABI boundary. */
export function encodeWalletLimits(
  limits: Limits,
): Omit<Limits, 'maxPremiumRateBps'> & { maxPremiumRateBps: number } {
  return {
    ...limits,
    maxPremiumRateBps: toSmallUint(limits.maxPremiumRateBps, 16),
  }
}
