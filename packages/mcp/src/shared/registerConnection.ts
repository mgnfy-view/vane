import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { type Runtime } from '../createRuntime.js'
import { registerTool } from '../registerTool.js'

/** Expose the active shared connection and its gas-funding address. */
export function registerConnection(server: McpServer, runtime: Runtime): void {
  if (!runtime.sharedWrite) return
  registerTool(server, runtime, {
    name: 'get_connection',
    description:
      'Show the authenticated owner, role, and delegated signer address for this connection.',
    schema: z.strictObject({}),
    access: 'read',
    run: () => ({
      owner: runtime.owner,
      role: runtime.role,
      delegate: runtime.signer,
    }),
  })
}
