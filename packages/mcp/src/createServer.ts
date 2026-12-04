import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { type Runtime } from './createRuntime.js'
import { registerConnection } from './shared/registerConnection.js'
import { registerAuditTools } from './tools/registerAuditTools.js'
import { registerBuyerTools } from './tools/registerBuyerTools.js'
import { registerOwnerTools } from './tools/registerOwnerTools.js'
import { registerReadTools } from './tools/registerReadTools.js'
import { registerScenarioTools } from './tools/registerScenarioTools.js'
import { registerUnderwriterTools } from './tools/registerUnderwriterTools.js'

/** Register the tools available to one isolated server identity. */
export function createServer(runtime: Runtime): McpServer {
  const server = new McpServer(
    { name: 'vane', version: '0.1.0' },
    {
      instructions: `Vane compute cover on ${runtime.sdk.client.network === 'local' ? 'local Anvil' : 'Hedera Testnet'}. Read the epoch and quotes before proposing or executing trades. All chain amounts in tool inputs and outputs are decimal strings.`,
    },
  )
  registerConnection(server, runtime)
  registerReadTools(server, runtime)
  registerScenarioTools(server, runtime)
  registerAuditTools(server, runtime)
  if (runtime.role === 'buyer') registerBuyerTools(server, runtime)
  if (runtime.role === 'underwriter') registerUnderwriterTools(server, runtime)
  registerOwnerTools(server, runtime)
  return server
}
