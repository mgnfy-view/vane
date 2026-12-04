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
