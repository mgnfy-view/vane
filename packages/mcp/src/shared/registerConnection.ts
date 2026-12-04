import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type Hash } from 'viem'
import { z } from 'zod'

import { type Runtime } from '../createRuntime.js'
import { registerTool } from '../registerTool.js'

/** Expose the active shared connection and its gas-funding address. */
export function registerConnection(server: McpServer, runtime: Runtime): void {
  if (!runtime.sharedWrite) return
  const { network, chain } = runtime.sdk.client
  const agentIdentity =
    network === 'testnet' && chain.id === 296
      ? runtime.agentIdentity
      : undefined
  registerTool(server, runtime, {
    name: 'get_connection',
    description:
      'Show the authenticated owner, role, and delegated signer address for this connection.',
    schema: z.strictObject({}),
    access: 'read',
    run: async () => ({
      owner: runtime.owner,
      role: runtime.role,
      delegate: runtime.signer,
      ...(agentIdentity ? { identity: await agentIdentity.status() } : {}),
    }),
  })

  if (!agentIdentity) return
  registerTool(server, runtime, {
    name: 'setup_agent_identity',
    description:
      'Optionally register this agent on Hedera Testnet. After authorizing and funding the delegate, run setup to prepare its decision topic and request the owner’s approval. Run setup again to verify the approval and finish bootstrap or update metadata after a delegate change.',
    schema: z.strictObject({
      transactionHash: z
        .string()
        .regex(/^0x[0-9a-f]{64}$/i)
        .transform((value) => value.toLowerCase() as Hash)
        .describe('Optional owner approval transaction hash to reconcile.')
        .optional(),
    }),
    access: 'setup',
    run: ({ transactionHash }) => agentIdentity.setup(transactionHash),
  })
}
