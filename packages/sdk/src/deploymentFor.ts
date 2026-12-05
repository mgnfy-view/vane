import { type Address, getAddress, zeroAddress } from 'viem'

/** EVM addresses for one Vane deployment. */
export type Deployment = {
  /** Market address. */
  readonly market: Address
  /** Wallet factory address. */
  readonly factory: Address
  /** Lens address. */
  readonly lens: Address
  /** USDC token facade address. */
  readonly usdc: Address
  /** Known model feed addresses. */
  readonly feeds?: readonly Address[]
  /** HCS registry topic ID when configured. */
  readonly registryTopic?: string
}

/** Resolve and normalize a testnet deployment, rejecting unset or zero core addresses. */
export function deploymentFor(config: Deployment): Deployment {
  function required(key: 'market' | 'factory' | 'lens' | 'usdc'): Address {
    const address = config[key]
    if (!address || address === zeroAddress)
      throw new Error(`Vane testnet ${key} address is not configured`)
    return getAddress(address)
  }
  const feeds = config.feeds?.map((address) => getAddress(address))
  const registryTopic = config.registryTopic
  return {
    market: required('market'),
    factory: required('factory'),
    lens: required('lens'),
    usdc: required('usdc'),
    ...(feeds ? { feeds } : {}),
    ...(registryTopic ? { registryTopic } : {}),
  }
}
