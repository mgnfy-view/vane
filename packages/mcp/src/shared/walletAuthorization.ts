import { createHash, randomBytes } from 'node:crypto'

import {
  InvalidGrantError,
  InvalidRequestError,
  InvalidTargetError,
  InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js'
import {
  type AuthorizationParams,
  type OAuthServerProvider,
} from '@modelcontextprotocol/sdk/server/auth/provider.js'
import { OAuthClientInformationFullSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import { type Express, json } from 'express'
import { type Pool } from 'pg'
import { type Address, getAddress } from 'viem'
import { createSiweMessage, parseSiweMessage } from 'viem/siwe'
import { z } from 'zod'

const scope = 'vane'
const role = z.enum(['buyer', 'underwriter'])
const id = z.string().regex(/^[a-f\d]{64}$/)
const address = z
  .string()
  .regex(/^0x[a-f\d]{40}$/i)
  .transform((value) => getAddress(value))
const signature = z
  .string()
  .regex(/^0x(?:[a-f\d]{2}){64,1024}$/i)
  .transform((value) => value as `0x${string}`)
const requestSchema = z.object({
  clientId: z.string(),
  challenge: z.string(),
  redirectUri: z.url(),
  state: z.string().optional(),
  resource: z.url(),
})
type Authorization = z.infer<typeof requestSchema>
type Role = z.infer<typeof role>

/** Wallet proof verifier for the deployment's public client. */
export type VerifyWallet = (input: {
  readonly address: Address
  readonly message: string
  readonly signature: `0x${string}`
}) => Promise<boolean>

/** Wire OAuth authorization-code grants to browser wallet proof and Postgres. */
export function walletAuthorization(parameters: {
  readonly app: Express
  readonly pool: Pool
  readonly resource: URL
  readonly chainId: number
  readonly verifyWallet: VerifyWallet
  readonly page: (appName: string, destination: string) => string
}): OAuthServerProvider {
  const { app, pool, resource, chainId, verifyWallet, page } = parameters
  const origin = resource.origin

  app.get('/wallet', async (req, res) => {
    const parsed = id.safeParse(req.query.request)
    if (!parsed.success) {
      res.sendStatus(400)
      return
    }
    const { rows } = await pool.query<{
      name: string | null
      redirect: string
    }>(
      `SELECT metadata->>'client_name' AS name, request->>'redirectUri' AS redirect FROM vane_oauth_requests
       JOIN vane_oauth_clients ON vane_oauth_clients.id = request->>'clientId'
       WHERE vane_oauth_requests.id = $1 AND expires_at > now()`,
      [digest(parsed.data)],
    )
    const [pending] = rows
    if (!pending) {
      res.sendStatus(410)
      return
    }
    res
      .set({
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'",
        'Referrer-Policy': 'no-referrer',
      })
      .type('html')
      .send(page(pending.name || 'MCP client', new URL(pending.redirect).host))
  })

  const browserJson = json({ limit: '4kb' })
  app.post('/wallet/challenge', browserJson, async (req, res) => {
    const input = z.object({ request: id, address, role }).safeParse(req.body)
    if (req.headers.origin !== origin || !input.success) {
      res.sendStatus(400)
      return
    }
    const { request, address: owner, role: selectedRole } = input.data
    const message = createSiweMessage({
      address: owner,
      chainId,
      domain: resource.host,
      nonce: secret(),
      uri: resource.href,
      version: '1',
      statement: consentStatement(selectedRole),
      expirationTime: new Date(Date.now() + 120_000),
    })
    const updated = await pool.query(
      `UPDATE vane_oauth_requests SET message = $2
       WHERE id = $1 AND expires_at > now()`,
      [digest(request), message],
    )
    if (!updated.rowCount) {
      res.sendStatus(410)
      return
    }
    res.set('Cache-Control', 'no-store').json({ message })
  })

  app.post('/wallet/approve', browserJson, async (req, res) => {
    const input = z
      .object({ request: id, address, role, signature })
      .safeParse(req.body)
    if (req.headers.origin !== origin || !input.success) {
      res.sendStatus(400)
      return
    }
    const {
      request,
      address: owner,
      signature: proof,
      role: selectedRole,
    } = input.data
    const {
      rows: [pending],
    } = await pool.query<{ message: string | null }>(
      'SELECT message FROM vane_oauth_requests WHERE id = $1 AND expires_at > now()',
      [digest(request)],
    )
    const challenge = pending?.message
      ? parseSiweMessage(pending.message)
      : undefined
    if (
      !pending?.message ||
      challenge?.address !== owner ||
      challenge.statement !== consentStatement(selectedRole) ||
      !challenge.expirationTime ||
      challenge.expirationTime.getTime() <= Date.now() ||
      !(await verifyWallet({
        address: owner,
        message: pending.message,
        signature: proof,
      }))
    ) {
      res.sendStatus(403)
      return
    }
    const code = secret()
    const {
      rows: [approved],
    } = await pool.query<{ request: unknown }>(
      `WITH consumed AS (
         DELETE FROM vane_oauth_requests WHERE id = $1 AND message = $2
           AND expires_at > now() RETURNING request
       )
       INSERT INTO vane_oauth_codes (id, request, owner, role, expires_at)
         SELECT $3, request, $4, $5, now() + interval '60 seconds' FROM consumed
       RETURNING request`,
      [digest(request), pending.message, digest(code), owner, selectedRole],
    )
    if (!approved) {
      res.sendStatus(410)
      return
    }
    const grant = requestSchema.parse(approved.request)
    const callback = new URL(grant.redirectUri)
    callback.searchParams.set('code', code)
    if (grant.state !== undefined)
      callback.searchParams.set('state', grant.state)
    res.set('Cache-Control', 'no-store').json({ redirect: callback.href })
  })

  return {
    clientsStore: {
      async getClient(clientId) {
        const {
          rows: [row],
        } = await pool.query<{ metadata: unknown }>(
          'SELECT metadata FROM vane_oauth_clients WHERE id = $1',
          [clientId],
        )
        return row
          ? OAuthClientInformationFullSchema.parse(row.metadata)
          : undefined
      },
      async registerClient(client) {
        if (
          client.token_endpoint_auth_method !== 'none' ||
          client.redirect_uris.some((uri) => !isCallback(uri))
        ) {
          throw new InvalidRequestError(
            'Register a public client with HTTPS or loopback callbacks.',
          )
        }
        const registered = {
          ...client,
          client_id: secret(),
          client_id_issued_at: Math.floor(Date.now() / 1000),
        }
        await pool.query('INSERT INTO vane_oauth_clients VALUES ($1, $2)', [
          registered.client_id,
          registered,
        ])
        return registered
      },
    },
    async authorize(client, input, res) {
      checkResource(input.resource, resource)
      if (input.scopes?.some((item) => item !== scope))
        throw new InvalidRequestError('Unsupported scope.')
      const request = secret()
      await pool.query(
        `INSERT INTO vane_oauth_requests (id, request, expires_at)
         VALUES ($1, $2, now() + interval '5 minutes')`,
        [digest(request), authorization(client.client_id, input, resource)],
      )
      res.redirect(303, `/wallet?request=${request}`)
    },
    async challengeForAuthorizationCode(client, code) {
      const {
        rows: [row],
      } = await pool.query<{ request: unknown }>(
        "SELECT request FROM vane_oauth_codes WHERE id = $1 AND request->>'clientId' = $2 AND request->>'resource' = $3 AND expires_at > now()",
        [digest(code), client.client_id, resource.href],
      )
      if (!row)
        throw new InvalidGrantError('Authorization code expired or invalid.')
      return requestSchema.parse(row.request).challenge
    },
    async exchangeAuthorizationCode(
      client,
      code,
      _verifier,
      redirectUri,
      target,
    ) {
      checkResource(target, resource)
      const access = secret()
      const refresh = secret()
      const result = await pool.query(
        `WITH consumed AS (
           DELETE FROM vane_oauth_codes WHERE id = $1 AND request->>'clientId' = $2
             AND request->>'redirectUri' = $3 AND request->>'resource' = $6
             AND expires_at > now()
           RETURNING owner, role
         )
         INSERT INTO vane_oauth_tokens
           SELECT $4, $5, $2, $6, owner, role, now() + interval '1 hour',
             now() + interval '30 days' FROM consumed`,
        [
          digest(code),
          client.client_id,
          redirectUri ?? client.redirect_uris[0],
          digest(access),
          digest(refresh),
          resource.href,
        ],
      )
      if (!result.rowCount)
        throw new InvalidGrantError('Authorization code expired or invalid.')
      return tokens(access, refresh)
    },
    async exchangeRefreshToken(client, refreshToken, scopes, target) {
      checkResource(target, resource)
      if (scopes?.some((item) => item !== scope))
        throw new InvalidRequestError('Unsupported scope.')
      const access = secret()
      const refresh = secret()
      const updated = await pool.query(
        `UPDATE vane_oauth_tokens SET access_id = $1, refresh_id = $2,
           expires_at = least(now() + interval '1 hour', refresh_expires_at)
         WHERE refresh_id = $3 AND client_id = $4 AND resource = $5
           AND refresh_expires_at > now()`,
        [
          digest(access),
          digest(refresh),
          digest(refreshToken),
          client.client_id,
          resource.href,
        ],
      )
      if (!updated.rowCount)
        throw new InvalidGrantError('Refresh token expired or invalid.')
      return tokens(access, refresh)
    },
    async verifyAccessToken(token) {
      const {
        rows: [row],
      } = await pool.query<{
        client_id: string
        owner: Address
        role: Role
        expires_at: Date
      }>(
        'SELECT client_id, owner, role, expires_at FROM vane_oauth_tokens WHERE access_id = $1 AND resource = $2 AND expires_at > now()',
        [digest(token), resource.href],
      )
      if (!row) throw new InvalidTokenError('Connect your wallet to Vane.')
      return {
        token,
        clientId: row.client_id,
        scopes: [scope],
        resource,
        expiresAt: Math.floor(row.expires_at.getTime() / 1000),
        extra: { owner: row.owner, role: row.role },
      }
    },
    async revokeToken(client, request) {
      await pool.query(
        'DELETE FROM vane_oauth_tokens WHERE client_id = $1 AND (access_id = $2 OR refresh_id = $2)',
        [client.client_id, digest(request.token)],
      )
    },
  }
}

function secret() {
  return randomBytes(32).toString('hex')
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function checkResource(requested: URL | undefined, resource: URL) {
  if (requested && requested.href !== resource.href)
    throw new InvalidTargetError('The resource must be this Vane MCP endpoint.')
}

function authorization(
  clientId: string,
  input: AuthorizationParams,
  resource: URL,
): Authorization {
  return {
    clientId,
    challenge: input.codeChallenge,
    redirectUri: input.redirectUri,
    ...(input.state !== undefined ? { state: input.state } : {}),
    resource: resource.href,
  }
}

function isCallback(value: string) {
  const url = new URL(value)
  return (
    !url.username &&
    !url.password &&
    !url.hash &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  )
}

function tokens(access: string, refresh: string) {
  return {
    access_token: access,
    refresh_token: refresh,
    token_type: 'Bearer',
    expires_in: 3600,
    scope,
  }
}

function consentStatement(selectedRole: Role): string {
  return `Connect to Vane MCP as a ${selectedRole}.`
}
