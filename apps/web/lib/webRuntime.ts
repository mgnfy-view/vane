import 'server-only'

import { readFileSync } from 'node:fs'

import { getAddress, isAddress } from 'viem'
import { z } from 'zod'

import {
  createVane,
  parseDeploymentManifest,
  resolveRpcUrl,
  type Vane,
  type VaneConfig,
  VaneError,
  verifyDeployment,
} from '@vane/sdk'

const envSchema = z.object({
  VANE_ENV: z.enum(['local', 'testnet']),
  VANE_DEPLOYMENT_FILE: z.string().min(1),
  VANE_RPC_URL: z.url({ protocol: /^https?$/ }).optional(),
  VANE_MIRROR_URL: z.url({ protocol: /^https$/ }).optional(),
  VANE_VIEW_OWNER: z
    .string()
    .refine(isAddress)
    .transform((value) => getAddress(value))
    .optional(),
  VANE_SIGN_SECRET: z.string().min(32).optional(),
})

/** Server-only workspace state and deployment clients. */
export type WebRuntime =
  | { readonly status: 'unconfigured'; readonly message: string }
  | {
      readonly status: 'ready'
      readonly sdk: Vane
      readonly chainConfig: VaneConfig
      readonly owner: ReturnType<typeof getAddress> | undefined
      readonly secret: string | undefined
      readonly localRpcUrl: string | undefined
    }

let runtime: Promise<WebRuntime> | undefined

/** Validate the configured deployment before serving Vane data. */
export function webRuntime(): Promise<WebRuntime> {
  runtime ??= loadRuntime().then((result) => {
    // A transient relay failure can recover on a later request.
    if (result.status !== 'ready') runtime = undefined
    return result
  })
  return runtime
}

async function loadRuntime(): Promise<WebRuntime> {
  const parsed = envSchema.safeParse({
    ...process.env,
    VANE_MIRROR_URL: process.env.VANE_MIRROR_URL || undefined,
    VANE_VIEW_OWNER: process.env.VANE_VIEW_OWNER || undefined,
  })
  if (!parsed.success)
    return {
      status: 'unconfigured',
      message:
        'Set VANE_ENV and VANE_DEPLOYMENT_FILE for this web environment.',
    }

  const env = parsed.data
  try {
    const deployment = parseDeploymentManifest(
      JSON.parse(readFileSync(env.VANE_DEPLOYMENT_FILE, 'utf8')),
      env.VANE_ENV,
    )
    const rpcUrl = resolveRpcUrl(env.VANE_ENV, env.VANE_RPC_URL)
    const chainConfig: VaneConfig = {
      network: env.VANE_ENV,
      deployment,
      rpcUrl,
      ...(env.VANE_MIRROR_URL ? { mirrorUrl: env.VANE_MIRROR_URL } : {}),
      pinReads: false,
    }
    const sdk = createVane(chainConfig)
    await verifyDeployment(sdk.client)
    return {
      status: 'ready',
      sdk,
      chainConfig,
      owner: env.VANE_VIEW_OWNER,
      secret: env.VANE_SIGN_SECRET,
      localRpcUrl: env.VANE_ENV === 'local' ? rpcUrl : undefined,
    }
  } catch (error) {
    return {
      status: 'unconfigured',
      message:
        error instanceof VaneError
          ? error.shortMessage
          : 'Check the deployment manifest and relay for the selected environment.',
    }
  }
}
