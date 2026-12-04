import { type Address } from 'viem'

import { type Network } from './constants/networks.js'
import { createVaneClient, type VaneConfig } from './createVaneClient.js'
import { makeTargets, type TargetContext } from './makeTargets.js'

/** Check an address against a network's deployment, registries, and signed request context. */
export async function isKnownTarget(
  address: Address,
  network: Network,
  options: Pick<VaneConfig, 'deployment' | 'rpcUrl' | 'transport'> & {
    context?: TargetContext
  } = {},
): Promise<boolean> {
  const { context, ...config } = options
  const { publicClient, deployment } = createVaneClient({ network, ...config })

  return makeTargets(publicClient, deployment).isKnownTarget(address, context)
}
