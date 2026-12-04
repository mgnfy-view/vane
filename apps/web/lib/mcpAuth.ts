import 'server-only'
import { randomBytes } from 'node:crypto'

import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { jwt, siwe } from 'better-auth/plugins'
import { getAddress, isAddress, isHex, verifyMessage } from 'viem'
import { parseSiweMessage } from 'viem/siwe'
import { z } from 'zod'

import { networks } from '@vane/sdk'

import { webDatabase } from './webDatabase'

const envSchema = z.object({
  VANE_ENV: z.enum(['local', 'testnet']),
  VANE_PUBLIC_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value)),
  BETTER_AUTH_SECRET: z.string().min(32),
  VANE_SIGNER_URL: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value)),
  VANE_SIGNER_TOKEN: z.string().min(32),
  VANE_SIGN_SECRET: z.string().min(32),
})

let pending: ReturnType<typeof openMcpAuth> | undefined

/** Load Better Auth and migrate its Postgres schema before serving requests. */
export function getMcpAuth(): ReturnType<typeof openMcpAuth> {
  pending ??= openMcpAuth().catch((error: unknown) => {
    pending = undefined
    throw error
  })
  return pending
}

async function openMcpAuth() {
  const env = envSchema.safeParse(process.env)
  if (!env.success) return undefined
  const options = env.data
  const { origin, host, href } = options.VANE_PUBLIC_ORIGIN
  if (href !== `${origin}/`)
    throw new Error('Configure an origin for VANE_PUBLIC_ORIGIN.')
  const resource = `${origin}/api/mcp`
  const chainId = networks[options.VANE_ENV].chain.id
  const pool = await webDatabase()
  if (!pool) return undefined
  const walletAddress = async (userId: string) => {
    const { rows } = await pool.query<{ address: string }>(
      'SELECT address FROM vane_auth_wallet WHERE "userId" = $1 AND "chainId" = $2 LIMIT 2',
      [userId, chainId],
    )
    const address = rows[0]?.address
    if (rows.length !== 1 || !address || !isAddress(address)) return undefined
    return getAddress(address)
  }
  const auth = betterAuth({
    baseURL: origin,
    secret: options.BETTER_AUTH_SECRET,
    database: pool,
    advanced: { cookiePrefix: `vane-${chainId}` },
    rateLimit: { enabled: true, storage: 'database' },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      siwe({
        domain: host,
        getNonce: async () => randomBytes(16).toString('hex'),
        schema: { walletAddress: { modelName: 'vane_auth_wallet' } },
        verifyMessage: async ({
          address,
          chainId: signedChain,
          message,
          signature,
        }) => {
          const { uri, expirationTime } = parseSiweMessage(message)
          if (
            signedChain !== chainId ||
            uri !== resource ||
            !expirationTime ||
            !isAddress(address) ||
            !isHex(signature)
          )
            return false
          return verifyMessage({ address, message, signature }).catch(
            () => false,
          )
        },
      }),
      mcp({
        resource,
        loginPage: '/mcp/login',
        consentPage: '/mcp/consent',
        scopes: mcpScopes,
        grantTypes: ['authorization_code', 'refresh_token'],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: 'infer',
        clientRegistrationDefaultScopes: mcpScopes,
        refreshTokenReuseInterval: 0,
        accessTokenExpiresIn: 15 * 60,
        customAccessTokenClaims: async ({ user, scopes }) => {
          // Use the token's approved role, even on refresh after the browser session expires.
          const role = mcpRole(scopes)
          if (!user || !role) return {}
          const owner = await walletAddress(user.id)
          return owner ? { vane_owner: owner, vane_role: role } : {}
        },
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
    ],
  })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('vane:better-auth'))",
    )
    const migrations = await getMigrations(auth.options)
    await migrations.runMigrations()
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }

  return {
    auth,
    pool,
    resource,
    chainId,
    walletAddress,
    origin,
    signerUrl: options.VANE_SIGNER_URL,
    signerToken: options.VANE_SIGNER_TOKEN,
    approval: { url: origin, secret: options.VANE_SIGN_SECRET },
  }
}

/** Serve Better Auth's endpoints and RFC 9728 discovery from their canonical paths. */
export async function handleMcpAuth(request: Request): Promise<Response> {
  const runtime = await getMcpAuth()
  if (!runtime) return new Response(null, { status: 503 })
  return runtime.auth.handler(request)
}

/** MCP scopes advertised to both native and hosted OAuth clients. */
export const mcpScopes = [
  'vane',
  'vane:buyer',
  'vane:underwriter',
  'offline_access',
]

/** Resolve the user's single approved Vane role from the access token scopes. */
function mcpRole(
  scopes: readonly string[],
): 'buyer' | 'underwriter' | undefined {
  const buyer = scopes.includes('vane:buyer')
  const underwriter = scopes.includes('vane:underwriter')
  if (buyer === underwriter) return undefined
  return buyer ? 'buyer' : 'underwriter'
}
