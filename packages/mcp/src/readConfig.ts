import { readFileSync } from 'node:fs'

import { type Hex } from 'viem'
import { z } from 'zod'

import {
  type DeploymentManifest,
  parseDeploymentManifest,
  resolveRpcUrl,
} from '@vane/sdk'

import { address } from './schemas.js'

// ==================== Types ====================

/** Parsed credentials, deployment and options for one environment. */
export type Config = ReturnType<typeof configSchema.parse> & {
  /** Contract addresses from the deployment file. */
  readonly deployment: DeploymentManifest
}

// ==================== Constants ====================

const configSchema = z
  .object({
    VANE_ENV: z.enum(['local', 'testnet']),
    VANE_DEPLOYMENT_FILE: z.string().min(1),
    VANE_ROLE: z.enum(['readonly', 'buyer', 'underwriter']).default('readonly'),
    VANE_OWNER: address.optional(),
    VANE_AGENT_KEY: z
      .custom<Hex>(
        (value) =>
          typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value),
      )
      .optional(),
    VANE_RPC_URL: z.url({ protocol: /^https?$/ }).optional(),
    VANE_MIRROR_URL: z.url({ protocol: /^https$/ }).optional(),
    VANE_PIN_READS: z.enum(['true', 'false']).default('false'),
    VANE_TRANSPORT: z.enum(['stdio', 'http']).default('stdio'),
    VANE_HTTP_HOST: z.string().default('127.0.0.1'),
    VANE_HTTP_PORT: z.coerce.number().int().min(1).max(65_535).default(8787),
    VANE_HTTP_TOKEN: z
      .string()
      .regex(/^[A-Za-z0-9_-]{32,}$/)
      .optional(),
    VANE_WEB_URL: z.url({ protocol: /^https?$/ }).optional(),
    VANE_SIGN_SECRET: z.string().min(32).optional(),
    VANE_HCS_ACCOUNT_ID: z
      .string()
      .regex(/^0\.0\.[1-9]\d*$/)
      .optional(),
    VANE_AGENT_UAID: z.string().trim().min(1).max(150).optional(),
  })
  .superRefine((env, ctx) => {
    const requireWhen = (enabled: boolean, keys: (keyof typeof env)[]) => {
      if (!enabled) return
      for (const key of keys) {
        if (env[key] === undefined)
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'Required for this configuration',
          })
      }
    }

    requireWhen(env.VANE_ROLE !== 'readonly', ['VANE_OWNER', 'VANE_AGENT_KEY'])
    requireWhen(env.VANE_TRANSPORT === 'http', ['VANE_HTTP_TOKEN'])
    requireWhen(Boolean(env.VANE_WEB_URL || env.VANE_SIGN_SECRET), [
      'VANE_WEB_URL',
      'VANE_SIGN_SECRET',
    ])
    requireWhen(Boolean(env.VANE_HCS_ACCOUNT_ID || env.VANE_AGENT_UAID), [
      'VANE_HCS_ACCOUNT_ID',
      'VANE_AGENT_UAID',
      'VANE_AGENT_KEY',
    ])
    if (
      env.VANE_ENV === 'local' &&
      (env.VANE_MIRROR_URL || env.VANE_HCS_ACCOUNT_ID || env.VANE_AGENT_UAID)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['VANE_ENV'],
        message: 'Mirror Node and HCS require Testnet',
      })
    if (
      env.VANE_ROLE === 'readonly' &&
      (env.VANE_AGENT_KEY || env.VANE_HCS_ACCOUNT_ID)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['VANE_ROLE'],
        message: 'Read-only mode does not accept signing credentials',
      })
    }
  })

/** Validate configuration without echoing values or credentials on failure. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = configSchema.safeParse(env)
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.flatMap(({ path }) => path))]
    throw new Error(`Invalid or missing MCP configuration: ${keys.join(', ')}.`)
  }

  resolveRpcUrl(parsed.data.VANE_ENV, parsed.data.VANE_RPC_URL)
  try {
    const data: unknown = JSON.parse(
      readFileSync(parsed.data.VANE_DEPLOYMENT_FILE, 'utf8'),
    )
    return {
      ...parsed.data,
      deployment: parseDeploymentManifest(data, parsed.data.VANE_ENV),
    }
  } catch {
    throw new Error(
      `VANE_DEPLOYMENT_FILE must identify a valid ${parsed.data.VANE_ENV} deployment.`,
    )
  }
}
