import { type Server } from 'node:http'

import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js'
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from '@modelcontextprotocol/sdk/server/auth/router.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import express from 'express'
import { type Pool } from 'pg'
import { getAddress, isAddressEqual } from 'viem'
import { z } from 'zod'

import { createVane, type VaneConfig, VaneError } from '@vane/sdk'

import { buildApproval } from '../buildApproval.js'
import { type Runtime } from '../createRuntime.js'
import { createServer } from '../createServer.js'
import { readManagedContract } from '../readManagedContract.js'
import { agentIdentityStore } from './agentIdentityStore.js'
import { createAgentIdentity } from './createAgentIdentity.js'
import { delegateClient } from './delegateClient.js'
import { transactionJournal } from './transactionJournal.js'
import { walletAuthorization } from './walletAuthorization.js'
import { walletCss, walletPage, walletScript } from './walletPage.js'

const identitySchema = z.object({
  owner: z
    .string()
    .regex(/^0x[\da-f]{40}$/i)
    .transform((value) => getAddress(value)),
  role: z.enum(['buyer', 'underwriter']),
})

/** Listen for shared MCP requests and bind each validated token to one owner and role. */
export async function startSharedHttp(parameters: {
  readonly pool: Pool
  readonly chain: VaneConfig
  readonly origin: URL
  readonly signerUrl: URL
  readonly signerToken: string
  readonly approval: NonNullable<Runtime['approval']>
  readonly host: string
  readonly port: number
  readonly trustProxy: boolean
}): Promise<Server> {
  const {
    pool,
    chain,
    origin,
    signerUrl,
    signerToken,
    approval,
    host,
    port,
    trustProxy,
  } = parameters
  const sdk = createVane(chain)
  const {
    publicClient,
    chain: { id: chainId },
    deployment,
  } = sdk.client
  const app = express()
  app.disable('x-powered-by')
  if (trustProxy) app.set('trust proxy', 1)
  const resource = new URL('/mcp', origin)
  const provider = walletAuthorization({
    app,
    pool,
    resource,
    chainId,
    verifyWallet: (input) => publicClient.verifyMessage(input),
    page: walletPage,
  })
  app.get('/wallet.js', (_req, res) => {
    res.type('js').send(walletScript)
  })
  app.get('/wallet.css', (_req, res) => {
    res.type('css').send(walletCss)
  })
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: origin,
      resourceServerUrl: resource,
      scopesSupported: ['vane'],
    }),
  )
  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1')
      const signerHealth = await fetch(new URL('/health', signerUrl), {
        headers: { Authorization: `Bearer ${signerToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(2_000),
      })
      const health = z.object({ chainId: z.literal(chainId) })
      if (
        !signerHealth.ok ||
        !health.safeParse(await signerHealth.json()).success
      ) {
        res.sendStatus(503)
        return
      }
      res.json({ chainId, environment: chain.network })
    } catch {
      res.sendStatus(503)
    }
  })
  app.all(
    '/mcp',
    requireBearerAuth({
      verifier: provider,
      requiredScopes: ['vane'],
      expectedResource: resource,
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
    }),
    async (req, res) => {
      if (req.headers.origin && req.headers.origin !== origin.origin) {
        res.sendStatus(403)
        return
      }
      if (req.method !== 'POST') {
        res.set('Allow', 'POST').sendStatus(405)
        return
      }

      const { owner, role } = identitySchema.parse(req.auth?.extra)
      const delegate = await delegateClient({
        url: signerUrl,
        token: signerToken,
        chainId,
        market: deployment.market,
        owner,
        role,
      })
      const signer = delegate.address
      const journal = transactionJournal({
        pool,
        chainId,
        signer,
        client: publicClient,
        sign: delegate.sign,
        authorize: async () => authorizeDelegate(runtime),
      })
      const agentIdentity =
        chain.network === 'testnet' && chainId === 296
          ? createAgentIdentity({
              sdk,
              owner,
              role,
              delegate,
              mcpUrl: resource.href,
              store: agentIdentityStore({
                pool,
                chainId,
                market: deployment.market,
                owner,
                role,
              }),
              approve: (label, calls, deadline) =>
                buildApproval(runtime, label, calls, deadline),
              readManagedAccount: () => readAuthorizedDelegate(runtime),
            })
          : undefined
      const runtime: Runtime = {
        sdk: createVane({
          ...chain,
          managedSigner: { address: signer, submit: journal.submit },
        }),
        role,
        owner,
        signer,
        approval,
        audit: undefined,
        ...(agentIdentity ? { agentIdentity } : {}),
        sharedWrite: journal.run,
        write: async (action) => action(),
      }
      const server = createServer(runtime)
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
      })
      res.once('close', () => server.close().catch(() => undefined))
      await server.connect(transport)
      await transport.handleRequest(req, res)
    },
  )
  app.use(
    (
      _error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (!res.headersSent)
        res.status(500).json({ error: 'Vane could not complete this request.' })
    },
  )
  return new Promise((resolve, reject) => {
    const listener = app.listen(port, host, () => resolve(listener))
    listener.once('error', reject)
  })
}

async function authorizeDelegate(runtime: Runtime) {
  const { signer, sdk } = runtime
  const now = (await sdk.client.publicClient.getBlock({ blockTag: 'latest' }))
    .timestamp
  const grant = await readAuthorizedDelegate(runtime)
  if (!signer || !isAddressEqual(grant.delegate, signer) || grant.expiry <= now)
    throw new VaneError(
      'Authorize the current delegate from the owner wallet before writing.',
      {
        code: 'delegateInactive',
      },
    )
}

async function readAuthorizedDelegate(runtime: Runtime) {
  if (runtime.role === 'buyer') {
    const { wallet, agent, agentExpiry } = await readManagedContract(
      runtime,
      'wallet',
    )
    return { address: wallet, delegate: agent, expiry: agentExpiry }
  }
  const { vault, pricer, pricerExpiry } = await readManagedContract(
    runtime,
    'vault',
  )
  return { address: vault, delegate: pricer, expiry: pricerExpiry }
}
