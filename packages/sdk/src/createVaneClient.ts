import {
  type Address,
  type Chain,
  createPublicClient,
  createWalletClient,
  type Hash,
  http,
  type LocalAccount,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem'

import { type GasOverrides } from './constants/gasLimits.js'
import { type Network, networks } from './constants/networks.js'
import { type Deployment, deploymentFor } from './deploymentFor.js'
import { makeMirror } from './makeMirror.js'
import { resolveRpcUrl } from './resolveRpcUrl.js'
import { type UnsignedCall } from './types.js'

// ==================== Types ====================

/** A signer that persists and submits prebuilt calls outside the SDK. */
export type ManagedSigner = {
  /** Address used for simulation and onchain authorization. */
  readonly address: Address
  /** Sign and submit the call or recover its prior submission. */
  readonly submit: (call: UnsignedCall) => Promise<Hash>
}

/** Network, deployment, and optional signer for the Vane client. */
export type VaneConfig = {
  /** Hedera network. */
  readonly network: Network
  /** Protocol addresses for a custom deployment. */
  readonly deployment?: Deployment
  /** JSON-RPC relay URL. */
  readonly rpcUrl?: string
  /** Mirror Node REST base URL. */
  readonly mirrorUrl?: string
  /** Custom viem transport. */
  readonly transport?: Transport
  /** Optional local EVM signer. */
  readonly account?: LocalAccount
  /** Optional signer backed by an external submission service. */
  readonly managedSigner?: ManagedSigner
  /** Optional connected wallet client. */
  readonly walletClient?: WalletClient
  /** Gas-limit overrides in EVM gas units. */
  readonly gas?: GasOverrides
  /** Disable block pinning for a relay that only supports latest reads. */
  readonly pinReads?: boolean
}

/** Shared network, addresses, and clients used by standalone SDK actions. */
type ClientBase = {
  /** Chain used for reads and writes. */
  readonly chain: Chain
  /** Validated protocol addresses. */
  readonly deployment: Deployment
  /** Public relay client. */
  readonly publicClient: PublicClient
  /** Configured connected signer, if present. */
  readonly walletClient: WalletClient | undefined
  /** Configured local signer, if present. */
  readonly account: LocalAccount | undefined
  /** Managed signer, when supplied. */
  readonly managedSigner?: ManagedSigner
  /** Gas-limit overrides by action. */
  readonly gas: GasOverrides
  /** Whether to pin reads to a block. */
  readonly pinReads: boolean
}

/** Vane client with the services available on its selected chain. */
export type VaneClient = ClientBase &
  (
    | { readonly network: 'local'; readonly mirror: undefined }
    | {
        readonly network: 'testnet'
        readonly mirror: ReturnType<typeof makeMirror>
      }
  )

// ==================== Action ====================

/** Create a browser-safe client for standalone SDK actions. */
export function createVaneClient(config: VaneConfig): VaneClient {
  const { network, account } = config
  if (
    network === 'local' &&
    (!config.deployment || config.mirrorUrl || config.deployment.registryTopic)
  )
    throw new TypeError(
      'Local Vane requires an explicit deployment. Mirror Node and HCS are available on Testnet.',
    )

  const { chain } = networks[network]
  const deployment = deploymentFor(config.deployment)
  const rpcUrl = resolveRpcUrl(network, config.rpcUrl)
  const transport =
    config.transport ??
    http(rpcUrl, { timeout: 10_000, fetchOptions: { redirect: 'error' } })
  const publicClient = createPublicClient({ chain, transport, cacheTime: 750 })
  const walletClient =
    config.walletClient ??
    (account && createWalletClient({ chain, transport, account }))

  const client = {
    chain,
    deployment,
    publicClient,
    walletClient,
    account,
    ...(config.managedSigner ? { managedSigner: config.managedSigner } : {}),
    gas: config.gas ?? {},
    pinReads: config.pinReads ?? true,
  }
  if (network === 'local') return { ...client, network, mirror: undefined }

  return {
    ...client,
    network,
    mirror: makeMirror(config.mirrorUrl ?? networks.testnet.mirrorUrl),
  }
}
