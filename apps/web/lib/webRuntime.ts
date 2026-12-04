import 'server-only'

import { readFileSync } from 'node:fs'

import { getAddress, isAddress, zeroAddress } from 'viem'
import { z } from 'zod'

import { createVane, type Vane } from '@vane/sdk'

const address = z
  .string()
  .refine((value) => isAddress(value) && value !== zeroAddress)
  .transform((value) => getAddress(value))

const envSchema = z.object({
  VANE_DEPLOYMENT_FILE: z.string().min(1),
  VANE_RPC_URL: z.url({ protocol: /^https?$/ }).optional(),
  VANE_VIEW_OWNER: address.optional(),
  VANE_SIGN_SECRET: z.string().min(32).optional(),
  VANE_LOCAL_CHAIN: z.enum(['true', 'false']).default('false'),
})

const deploymentSchema = z.object({
  market: address,
  factory: address,
  lens: address,
  usdc: address,
  feeds: z.array(address).optional(),
})

/** Server-only workspace state and deployment clients. */
export type WebRuntime =
  | { readonly status: 'unconfigured'; readonly message: string }
  | {
      readonly status: 'ready'
      readonly sdk: Vane
      readonly owner: ReturnType<typeof getAddress> | undefined
      readonly secret: string | undefined
      readonly localRpcUrl: string | undefined
    }

let runtime: WebRuntime | undefined

/** Resolve the configured deployment once per server process. */
export function webRuntime(): WebRuntime {
  if (runtime) return runtime
  runtime = loadRuntime()
  return runtime
}

function loadRuntime(): WebRuntime {
  const parsed = envSchema.safeParse(process.env)
  if (!parsed.success)
    return {
      status: 'unconfigured',
      message:
        'Set VANE_DEPLOYMENT_FILE to a Vane deployment and check the web environment.',
    }

  try {
    const env = parsed.data
    const { feeds, ...contracts } = deploymentSchema.parse(
      JSON.parse(readFileSync(env.VANE_DEPLOYMENT_FILE, 'utf8')),
    )
    const localRpcUrl =
      env.VANE_LOCAL_CHAIN === 'true'
        ? loopbackRelay(env.VANE_RPC_URL)
        : undefined
    if (env.VANE_LOCAL_CHAIN === 'true' && !localRpcUrl)
      return {
        status: 'unconfigured',
        message: 'Local chain mode requires a loopback RPC URL.',
      }

    const sdk = createVane({
      network: 'testnet',
      deployment: { ...contracts, ...(feeds ? { feeds } : {}) },
      ...(env.VANE_RPC_URL ? { rpcUrl: env.VANE_RPC_URL } : {}),
      pinReads: false,
    })
    return {
      status: 'ready',
      sdk,
      owner: env.VANE_VIEW_OWNER,
      secret: env.VANE_SIGN_SECRET,
      localRpcUrl,
    }
  } catch {
    return {
      status: 'unconfigured',
      message:
        'The deployment file could not be loaded. Check its market, factory, lens, and USDC addresses.',
    }
  }
}

function loopbackRelay(value: string | undefined) {
  if (!value) return undefined
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash) return undefined
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')
    return undefined
  return url.href
}
