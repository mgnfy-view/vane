import { type Hash } from 'viem'
import { z } from 'zod'

import { type Runtime } from '../createRuntime.js'
import { registerTool, type ToolServer } from '../registerTool.js'

/** Expose the active shared connection and its gas-funding address. */
export function registerConnection(server: ToolServer, runtime: Runtime): void {
  if (!runtime.sharedWrite) return
  const { agentIdentity } = runtime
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
      'Set up this agent’s identity and decision trail. Authorize and fund the delegate first. If setup returns an owner approval, sign it and run setup again to confirm.',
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
