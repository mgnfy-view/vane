import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'

import { getAddress, type Hex, isAddress } from 'viem'
import { z } from 'zod'

import { type Network } from '@vane/sdk'

const address = z
  .string()
  .refine((value) => isAddress(value))
  .transform((value) => getAddress(value))
const secret = z.string().min(32)
const port = z.coerce.number().int().min(1024).max(65_535)
const localSchema = z.strictObject({
  VANE_ENV: z.literal('local').optional(),
  HEDERA_FORK_RPC_URL: z.url({ protocol: /^https?$/ }).optional(),
  HEDERA_FORK_MIRROR_URL: z.url({ protocol: /^https?$/ }).optional(),
  VANE_LOCAL_RPC_PORT: port.default(8545),
  VANE_WEB_PORT: port.default(3000),
  VANE_BUYER_PORT: port.default(8787),
  VANE_UNDERWRITER_PORT: port.default(8788),
})
const testnetSchema = z.strictObject({
  VANE_ENV: z.literal('testnet').optional(),
  VANE_DEPLOYMENT_FILE: z.string().min(1),
  VANE_RPC_URL: z.url({ protocol: /^https$/ }).optional(),
  VANE_MIRROR_URL: z.url({ protocol: /^https$/ }).optional(),
  VANE_WEB_PORT: port.default(3001),
  VANE_READONLY_PORT: port.default(8790),
  VANE_BUYER_PORT: port.default(8791),
  VANE_UNDERWRITER_PORT: port.default(8792),
  VANE_VIEW_OWNER: address.optional(),
  VANE_SIGN_SECRET: secret.optional(),
  VANE_BUYER_OWNER: address.optional(),
  VANE_BUYER_AGENT_KEY: privateKey().optional(),
  VANE_BUYER_HCS_ACCOUNT_ID: accountId().optional(),
  VANE_BUYER_AGENT_UAID: uaid().optional(),
  VANE_UNDERWRITER_OWNER: address.optional(),
  VANE_UNDERWRITER_AGENT_KEY: privateKey().optional(),
  VANE_UNDERWRITER_HCS_ACCOUNT_ID: accountId().optional(),
  VANE_UNDERWRITER_AGENT_UAID: uaid().optional(),
})

/** Role-specific Testnet signer configuration passed only to that process. */
export type RoleConfig = {
  readonly VANE_OWNER: string
  readonly VANE_AGENT_KEY: Hex
  readonly VANE_HCS_ACCOUNT_ID?: string
  readonly VANE_AGENT_UAID?: string
}

/** Load only the selected root profile. Local startup permits defaults. */
export async function readProfile(parameters: {
  readonly root: string
  readonly network: Network
  readonly isSmoke: boolean
}): Promise<
  | {
      readonly network: 'local'
      readonly options: z.output<typeof localSchema>
    }
  | {
      readonly network: 'testnet'
      readonly options: z.output<typeof testnetSchema>
      readonly deploymentFile: string
      readonly buyer: RoleConfig | undefined
      readonly underwriter: RoleConfig | undefined
    }
> {
  const { root, network, isSmoke } = parameters
  const profile = join(root, `.env.${network}`)
  let values: NodeJS.ProcessEnv
  try {
    values = parseEnv(await readFile(profile, 'utf8'))
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      throw error
    if (network === 'testnet')
      throw new Error(
        'Create .env.testnet from .env.testnet.example and provide an existing Testnet deployment manifest.',
      )
    values = {}
  }
  for (const [key, value] of Object.entries(values)) {
    if (value === '') delete values[key]
  }

  if (network === 'local') {
    if (process.env.HEDERA_FORK_RPC_URL)
      values.HEDERA_FORK_RPC_URL = process.env.HEDERA_FORK_RPC_URL
    if (process.env.HEDERA_FORK_MIRROR_URL)
      values.HEDERA_FORK_MIRROR_URL = process.env.HEDERA_FORK_MIRROR_URL
    return { network, options: validate(localSchema, values, network) }
  }

  const options = validate(testnetSchema, values, network)
  return {
    network,
    options,
    deploymentFile: resolve(root, options.VANE_DEPLOYMENT_FILE),
    buyer: isSmoke ? undefined : readRole(options, 'BUYER'),
    underwriter: isSmoke ? undefined : readRole(options, 'UNDERWRITER'),
  }
}

function validate<Schema extends z.ZodObject>(
  schema: Schema,
  values: NodeJS.ProcessEnv,
  network: Network,
): z.output<Schema> {
  const unrecognized = Object.keys(values).filter(
    (key) => !(key in schema.shape),
  )
  if (unrecognized.length)
    throw new Error(
      `.env.${network} does not accept: ${unrecognized.join(', ')}.`,
    )

  const result = schema.safeParse(values)
  if (result.success) return result.data

  const fields = [
    ...new Set(result.error.issues.flatMap((issue) => issue.path)),
  ]
  throw new Error(`Check ${fields.join(', ')} in .env.${network}.`)
}

function readRole(
  env: z.output<typeof testnetSchema>,
  role: 'BUYER' | 'UNDERWRITER',
) {
  const owner = env[`VANE_${role}_OWNER`]
  const key = env[`VANE_${role}_AGENT_KEY`]
  const account = env[`VANE_${role}_HCS_ACCOUNT_ID`]
  const identity = env[`VANE_${role}_AGENT_UAID`]
  if (!(owner || key || account || identity)) return undefined

  if (!owner || !key || Boolean(account) !== Boolean(identity))
    throw new Error(
      `Configure owner and agent key for ${role.toLowerCase()}, and supply both HCS fields when enabling audit writes.`,
    )
  return {
    VANE_OWNER: owner,
    VANE_AGENT_KEY: key,
    ...(account && identity
      ? { VANE_HCS_ACCOUNT_ID: account, VANE_AGENT_UAID: identity }
      : {}),
  }
}

function privateKey() {
  return z.custom<Hex>(
    (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value),
  )
}

function accountId() {
  return z.string().regex(/^0\.0\.[1-9]\d*$/)
}

function uaid() {
  return z.string().trim().min(1).max(150)
}
