/** Narrow to viem's number representation for Solidity uint16 and uint32. */
export function toSmallUint(value: bigint, bits: 16 | 32): number {
  if (value < 0n || value >= 1n << BigInt(bits))
    throw new RangeError(`Value does not fit uint${bits}`)
  return Number(value)
}
