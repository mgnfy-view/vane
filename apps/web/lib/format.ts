import { units } from '@vane/sdk'

/** Format USDC without losing precision in large balances. */
export const usdc = (value: bigint): string => {
  const [whole = '0', fraction = ''] = units.formatUsdc(value).split('.')
  const integer = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction ? `${integer}.${fraction.padEnd(2, '0')}` : integer
}

/** Compact address for tables. */
export const short = (address: string): string =>
  `${address.slice(0, 6)}…${address.slice(-4)}`

/** Format a chain timestamp for server and browser rendering with the same timezone. */
export const dateTime = (seconds: bigint | string): string => {
  const epochSec =
    typeof seconds === 'string' ? BigInt(seconds.split('.')[0] ?? '0') : seconds
  if (epochSec <= 0n || epochSec > 8_640_000_000_000n) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(Number(epochSec) * 1000)
}
