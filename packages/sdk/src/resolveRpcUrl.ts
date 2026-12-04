import { type Network, networks } from './constants/networks.js'

/** Resolve the relay URL and enforce the transport boundary for the selected environment. */
export function resolveRpcUrl(network: Network, override?: string): string {
  const relay = override ?? networks[network].chain.rpcUrls.default.http[0]
  if (!relay) throw new TypeError('Configure the environment RPC URL.')
  const url = new URL(relay)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)

  if (network === 'local') {
    if (
      !loopback ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new TypeError(
        'Local Vane requires a loopback RPC URL without credentials.',
      )
  } else if (url.protocol !== 'https:' || loopback) {
    throw new TypeError('Testnet Vane requires an HTTPS Testnet relay URL.')
  }

  return url.href
}
