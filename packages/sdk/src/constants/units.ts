import { formatUnits, parseUnits } from 'viem'

function parseExact(value: string, decimals: number): bigint {
  if (
    !/^\d+(\.\d+)?$/.test(value) ||
    (value.split('.')[1]?.replace(/0+$/, '').length ?? 0) > decimals
  ) {
    throw new RangeError(
      `Expected an unsigned decimal with at most ${decimals} fractional digits`,
    )
  }
  return parseUnits(value, decimals)
}

const parseUsdc = (value: string) => parseExact(value, 6)
const formatUsdc = (value: bigint) => formatUnits(value, 6)
const parsePrice = parseUsdc
const formatPrice = formatUsdc
const percentToBps = (value: string) => parseExact(value, 2)
const bpsToPercent = (value: bigint) => formatUnits(value, 2)
const weibarsPerTinybar = 10_000_000_000n
const parseHbar = (value: string) => parseExact(value, 8) * weibarsPerTinybar
const formatHbar = (weibars: bigint) => formatUnits(weibars, 18)
const parseTinybars = (value: string) => parseExact(value, 8)
const formatTinybars = (tinybars: bigint) => formatUnits(tinybars, 8)

/** Decimal conversions for contract USDC, bps, and Hedera HBAR. */
export const units = {
  /** Parse USDC to six-decimal base units. */
  parseUsdc,
  /** Format six-decimal USDC base units. */
  formatUsdc,
  /** Parse USDC per million output tokens to base units. */
  parsePrice,
  /** Format USDC base units per million output tokens. */
  formatPrice,
  /** Parse a percentage to integer basis points. */
  percentToBps,
  /** Format integer basis points as a percentage. */
  bpsToPercent,
  /** Number of relay weibars in one native Hedera tinybar. */
  weibarsPerTinybar,
  /** Parse HBAR to relay weibars. */
  parseHbar,
  /** Format relay weibars as HBAR. */
  formatHbar,
  /** Parse HBAR to native tinybars. */
  parseTinybars,
  /** Format native tinybars as HBAR. */
  formatTinybars,
} as const
