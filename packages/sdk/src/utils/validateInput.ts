/** Throw when an action contains an unsupported number of items. */
export function assertCount(
  count: number,
  min: number,
  max: number,
  label: string,
): void {
  if (count < min || count > max)
    throw new RangeError(`${label} must contain ${min}–${max} items`)
}

/** Narrow to viem's number representation for Solidity uint16 and uint32. */
export function toSmallUint(value: bigint, bits: 16 | 32): number {
  if (value < 0n || value >= 1n << BigInt(bits))
    throw new RangeError(`Value does not fit uint${bits}`)
  return Number(value)
}
