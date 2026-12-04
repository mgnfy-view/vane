import { type Address, getAddress, isAddress, zeroAddress } from 'viem'
import { z } from 'zod'

import { type Network, networks } from './constants/networks.js'
import { type Deployment } from './deploymentFor.js'

/** Chain identity and public contract addresses shared across Vane processes. */
export type DeploymentManifest = Deployment & {
  /** Environment that owns the deployment. */
  readonly environment: Network
  /** EVM chain ID of that environment. */
  readonly chainId: number
}

const address = z
  .custom<Address>(
    (value) =>
      typeof value === 'string' && isAddress(value) && value !== zeroAddress,
  )
  .transform((value) => getAddress(value))

const manifest = z.strictObject({
  environment: z.enum(['local', 'testnet']),
  chainId: z.number().int(),
  market: address,
  factory: address,
  lens: address,
  usdc: address,
  feeds: z.array(address).optional(),
  registryTopic: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
})

/** Validate a public deployment manifest against the explicitly selected environment. */
export function parseDeploymentManifest(
  value: unknown,
  expected: Network,
): DeploymentManifest {
  const { feeds, registryTopic, ...deployment } = manifest.parse(value)
  if (
    deployment.environment !== expected ||
    deployment.chainId !== networks[expected].chain.id
  )
    throw new TypeError(
      `The deployment manifest does not match ${expected} chain ${networks[expected].chain.id}.`,
    )
  if (expected === 'local' && registryTopic)
    throw new TypeError('HCS topics require a Testnet deployment.')

  return {
    ...deployment,
    ...(feeds ? { feeds } : {}),
    ...(registryTopic ? { registryTopic } : {}),
  }
}
