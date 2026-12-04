import { readFileSync } from 'node:fs'

import { z } from 'zod'

import { createVane, parseDeploymentManifest, type Vane } from '@vane/sdk'

import { type startSharedHttp } from './startSharedHttp.js'

const config = z.object({
  VANE_ENV: z.enum(['local', 'testnet']),
  VANE_DEPLOYMENT_FILE: z.string().min(1),
  VANE_RPC_URL: z.url({ protocol: /^https?$/ }).optional(),
  VANE_MIRROR_URL: z.url({ protocol: /^https$/ }).optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
  VANE_MCP_ORIGIN: z.url({ protocol: /^https?$/ }),
  VANE_SIGNER_URL: z.url({ protocol: /^https?$/ }),
  VANE_SIGNER_TOKEN: z.string().min(32),
  VANE_WEB_URL: z.url({ protocol: /^https?$/ }),
  VANE_SIGN_SECRET: z.string().min(32),
  VANE_HTTP_HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1024).max(65_535).default(8787),
  VANE_TRUST_PROXY: z.enum(['true', 'false']).default('false'),
})

/** Validate the hosted MCP environment and load its shared deployment. */
export function readSharedConfig(env: NodeJS.ProcessEnv): {
  readonly databaseUrl: string
  readonly sdk: Vane
  readonly http: Omit<Parameters<typeof startSharedHttp>[0], 'pool'>
} {
  const options = config.parse(env)
  const origin = new URL(options.VANE_MCP_ORIGIN)
  const isLoopback = ['localhost', '127.0.0.1'].includes(origin.hostname)
  if (
    origin.href !== `${origin.origin}/` ||
    (origin.protocol !== 'https:' && !isLoopback)
  ) {
    throw new Error(
      'Set an HTTPS MCP origin, or use loopback for local development.',
    )
  }
  const network = options.VANE_ENV
  const chain = {
    network,
    deployment: parseDeploymentManifest(
      JSON.parse(readFileSync(options.VANE_DEPLOYMENT_FILE, 'utf8')),
      network,
    ),
    ...(options.VANE_RPC_URL ? { rpcUrl: options.VANE_RPC_URL } : {}),
    ...(options.VANE_MIRROR_URL ? { mirrorUrl: options.VANE_MIRROR_URL } : {}),
    pinReads: false,
  }

  return {
    databaseUrl: options.DATABASE_URL,
    sdk: createVane(chain),
    http: {
      origin,
      chain,
      approval: { url: options.VANE_WEB_URL, secret: options.VANE_SIGN_SECRET },
      signerUrl: new URL(options.VANE_SIGNER_URL),
      signerToken: options.VANE_SIGNER_TOKEN,
      host: options.VANE_HTTP_HOST,
      port: options.PORT,
      trustProxy: options.VANE_TRUST_PROXY === 'true',
    },
  }
}
