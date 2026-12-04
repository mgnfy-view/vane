import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { type privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'
import { z } from 'zod'

import { vaneLocal } from '@vane/sdk'

type Account = ReturnType<typeof privateKeyToAccount>

const callbackUrl = 'http://127.0.0.1:9191/oauth'
const scopes = 'vane vane:buyer vane:underwriter offline_access'
const oauthEndpoints = z.object({
  issuer: z.url(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  registration_endpoint: z.url(),
})
type OAuthEndpoints = z.infer<typeof oauthEndpoints>

/** Register a native test client and sign in disposable Anvil wallets via the public OAuth flow. */
export async function connectSmokeOAuth(
  resource: string,
): Promise<
  (
    account: Account,
    wrong: Account,
    role?: 'buyer' | 'underwriter',
  ) => Promise<string>
> {
  const oauth = await discoverOAuth(resource)
  const clientId = z.object({ client_id: z.string() }).parse(
    await jsonRequest(oauth.registration_endpoint, {
      client_name: 'Vane integration smoke',
      token_endpoint_auth_method: 'none',
      redirect_uris: [callbackUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: scopes,
    }),
  ).client_id
  return (account, wrong, role) =>
    login(resource, oauth, clientId, account, wrong, role)
}

async function login(
  resource: string,
  oauth: OAuthEndpoints,
  clientId: string,
  account: Account,
  wrong: Account,
  role: 'buyer' | 'underwriter' = 'buyer',
) {
  const origin = new URL(resource).origin
  const redirect = callbackUrl
  const state = randomUUID()
  const verifier = randomBytes(32).toString('base64url')
  const url = new URL(oauth.authorization_endpoint)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    resource,
    state,
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    scope: scopes,
  }).toString()
  const loginPage = await fetch(url, {
    headers: { Accept: 'text/html' },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  })
  const location =
    loginPage.headers.get('location') ??
    z.object({ url: z.string() }).parse(await loginPage.json()).url
  const loginUrl = new URL(location, origin)
  assert.equal(
    loginUrl.pathname,
    '/mcp/login',
    'OAuth did not request wallet login',
  )
  const oauthQuery = loginUrl.search.slice(1)
  const verify = `${oauth.issuer}/siwe/verify`
  const newMessage = async () => {
    const { nonce } = z
      .object({ nonce: z.string() })
      .parse(await jsonRequest(`${oauth.issuer}/siwe/nonce`, {}, origin))
    return createSiweMessage({
      address: account.address,
      chainId: vaneLocal.id,
      domain: new URL(origin).host,
      uri: resource,
      version: '1',
      nonce,
      expirationTime: new Date(Date.now() + 120_000),
      statement: 'Sign in to Vane for MCP authorization.',
    })
  }
  const badMessage = await newMessage()
  await assert.rejects(
    jsonRequest(
      verify,
      {
        message: badMessage,
        signature: await wrong.signMessage({ message: badMessage }),
      },
      origin,
    ),
    /401/,
  )
  const message = await newMessage()
  const proof = {
    message,
    signature: await account.signMessage({ message }),
  }
  const signedIn = await fetch(verify, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(proof),
    signal: AbortSignal.timeout(15_000),
  })
  assert(signedIn.ok, `SIWE verification returned ${signedIn.status}`)
  const cookie = signedIn.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  assert(cookie, 'SIWE did not issue a session cookie')
  await assert.rejects(jsonRequest(verify, proof, origin), /401/)
  const consentUrl = new URL(`/mcp/consent?${oauthQuery}`, origin)
  const consentPage = await fetch(consentUrl, {
    headers: { Cookie: cookie },
    signal: AbortSignal.timeout(15_000),
  })
  assert(consentPage.ok, `Consent page returned ${consentPage.status}`)
  assert(
    (await consentPage.text()).includes(account.address),
    'Consent did not display the verified wallet',
  )
  const completion = await fetch(`${oauth.issuer}/oauth2/consent`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: cookie,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      accept: true,
      scope: `vane vane:${role} offline_access`,
      oauth_query: consentUrl.search.slice(1),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  assert(completion.ok, `Consent returned ${completion.status}`)
  const callback = new URL(
    z.object({ url: z.url() }).parse(await completion.json()).url,
  )
  assert.equal(
    callback.searchParams.get('state'),
    state,
    `OAuth callback omitted state (${callback.searchParams.get('error') ?? callback.pathname})`,
  )
  const code = callback.searchParams.get('code')
  assert(
    code,
    `OAuth callback omitted the code (${callback.searchParams.get('error') ?? callback.pathname})`,
  )
  const exchange = (codeVerifier: string) =>
    fetch(oauth.token_endpoint, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirect,
        resource,
      }),
      signal: AbortSignal.timeout(10_000),
    })
  assert.equal(
    (await exchange(randomBytes(32).toString('base64url'))).status,
    400,
    'Token exchange did not reject incorrect PKCE',
  )
  const response = await exchange(verifier)
  assert.equal(
    response.status,
    200,
    `Token exchange rejected valid PKCE (${response.status})`,
  )
  const tokens = z.object({
    access_token: z.string(),
    refresh_token: z.string(),
  })
  const token = tokens.parse(await response.json())
  const refresh = (scope?: string) =>
    fetch(oauth.token_endpoint, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: token.refresh_token,
        resource,
        ...(scope ? { scope } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    })
  const oppositeRole = role === 'buyer' ? 'underwriter' : 'buyer'
  assert.equal(
    (await refresh(`vane vane:${oppositeRole}`)).status,
    400,
    'OAuth let a refresh token change roles',
  )
  const rotated = await refresh()
  assert.equal(
    rotated.status,
    200,
    `OAuth rejected refresh (${rotated.status})`,
  )
  const fresh = tokens.parse(await rotated.json())
  assert.notEqual(
    fresh.refresh_token,
    token.refresh_token,
    'OAuth did not rotate the refresh token',
  )
  // Better Auth revokes the token family on code replay, so test this after rotation.
  assert.equal(
    (await exchange(verifier)).status,
    400,
    'OAuth did not reject replay of the code',
  )
  return fresh.access_token
}

async function discoverOAuth(mcpUrl: string): Promise<OAuthEndpoints> {
  const resource = new URL(mcpUrl)
  const challenge = await fetch(resource, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
  })
  assert.equal(challenge.status, 401)
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(
    challenge.headers.get('www-authenticate') ?? '',
  )?.[1]
  assert(metadataUrl, 'MCP did not advertise protected resource metadata')
  const metadata = await fetch(metadataUrl, {
    signal: AbortSignal.timeout(10_000),
  })
  const info = z
    .object({
      resource: z.url(),
      authorization_servers: z.array(z.url()).min(1),
    })
    .parse(await metadata.json())
  assert.equal(info.resource, mcpUrl)
  const [issuer] = info.authorization_servers
  assert(issuer)
  const server = new URL(issuer)
  const discovery = await fetch(
    new URL(
      `/.well-known/oauth-authorization-server${server.pathname}`,
      server,
    ),
    {
      signal: AbortSignal.timeout(10_000),
    },
  )
  assert(discovery.ok, `OAuth discovery returned ${discovery.status}`)
  return oauthEndpoints.parse(await discovery.json())
}

async function jsonRequest(
  url: string,
  body: unknown,
  origin?: string,
): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    const failure = z
      .object({ code: z.string().optional(), error: z.string().optional() })
      .safeParse(await response.json().catch(() => null))
    throw new Error(
      `${new URL(url).pathname}: ${response.status} ${failure.data?.code ?? failure.data?.error ?? ''}`,
    )
  }
  return response.json()
}
