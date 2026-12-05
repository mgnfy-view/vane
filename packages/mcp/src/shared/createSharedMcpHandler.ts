import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { type Pool } from 'pg'
import { type Address, isAddressEqual } from 'viem'

import { createVane, type VaneConfig, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { registerServerTools, serverInstructions } from '../createServer.js'
import { readManagedVault, readManagedWallet } from '../managedContracts.js'
import { buildApproval } from '../ownerApprovals.js'
import { agentIdentityStore } from './agentIdentityStore.js'
import { createAgentIdentity } from './createAgentIdentity.js'
import { createApprovalStore } from './createApprovalStore.js'
import { delegateClient } from './delegateClient.js'
import { hcsTrail } from './hcsTrail.js'
import { pgTrail } from './pgTrail.js'
import { playbookStore } from './playbookStore.js'
import { transactionJournal } from './transactionJournal.js'

/** Serve the shared tools for the owner and role verified by the web server. */
export async function createSharedMcpHandler(parameters: {
  readonly pool: Pool
  readonly chain: VaneConfig
  readonly mcpUrl: string
  readonly signerUrl: URL
  readonly signerToken: string
  readonly approval: Pick<NonNullable<Runtime['approval']>, 'url' | 'secret'>
  readonly owner: Address
  readonly role: 'buyer' | 'underwriter'
}): Promise<(request: Request) => Promise<Response>> {
  const { pool, chain, mcpUrl, signerUrl, signerToken, approval, owner, role } =
    parameters
  const sdk = createVane(chain)
  const {
    publicClient,
    chain: { id: chainId },
    deployment,
  } = sdk.client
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
  const localTrail =
    chain.network === 'local'
      ? pgTrail(pool, async () => (await publicClient.getBlock()).timestamp)
      : undefined
  const decisionTrail =
    localTrail ??
    (sdk.mirror && delegate.decision
      ? hcsTrail(sdk.mirror, delegate.decision)
      : undefined)
  const agentIdentity = createAgentIdentity({
    sdk,
    owner,
    role,
    mcpUrl,
    readManagedAccount: () => readAuthorizedDelegate(runtime),
    delegate: localTrail
      ? {
          address: signer,
          async identityTopic(operation) {
            const topicId = `local:${operation.attemptId}`
            if (operation.action === 'profile')
              await localTrail.append(topicId, operation.profile)
            return { topicId }
          },
        }
      : delegate,
    store: agentIdentityStore({
      pool,
      chainId,
      market: deployment.market,
      owner,
      role,
    }),
    approve: (label, calls, deadline) =>
      buildApproval(runtime, label, calls, deadline),
  })
  const runtime: Runtime = {
    sdk: createVane({
      ...chain,
      managedSigner: { address: signer, submit: journal.submit },
    }),
    role,
    owner,
    signer,
    approval: { ...approval, put: createApprovalStore(pool).put },
    audit: undefined,
    agentIdentity,
    ...(decisionTrail ? { decisionTrail } : {}),
    playbook: playbookStore({
      pool,
      chainId,
      market: deployment.market,
      owner,
      delegate: signer,
      role,
    }),
    sharedWrite: journal.run,
    write: async (action) => action(),
  }
  const handler = createMcpHandler(
    () => {
      const server = new McpServer(
        { name: 'vane', version: '0.1.0' },
        { instructions: serverInstructions(runtime) },
      )
      registerServerTools(server, runtime)
      return server
    },
    { legacy: 'stateless' },
  )
  return (request) => handler.fetch(request)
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
    const { wallet, agent, agentExpiry } = await readManagedWallet(runtime)
    return { address: wallet, delegate: agent, expiry: agentExpiry }
  }
  const { vault, pricer, pricerExpiry } = await readManagedVault(runtime)
  return { address: vault, delegate: pricer, expiry: pricerExpiry }
}
