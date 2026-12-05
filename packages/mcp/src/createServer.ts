import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { vaneBuyer, vaneSeller } from '@vane/skills'

import { type Runtime } from './createRuntime.js'
import { registerPlaybookTools } from './playbooks/registerPlaybookTools.js'
import { type ToolServer } from './registerTool.js'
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
    { instructions: serverInstructions(runtime) },
  )
  registerServerTools(server, runtime)
  return server
}

/** Register Vane tools identically for standalone and shared MCP. */
export function registerServerTools(
  server: ToolServer,
  runtime: Runtime,
): void {
  registerConnection(server, runtime)
  registerReadTools(server, runtime)
  if (runtime.playbook) registerPlaybookTools(server, runtime)
  else registerScenarioTools(server, runtime)
  registerAuditTools(server, runtime)
  if (runtime.role === 'buyer') registerBuyerTools(server, runtime)
  if (runtime.role === 'underwriter') registerUnderwriterTools(server, runtime)
  registerOwnerTools(server, runtime)
  if (runtime.playbook && runtime.role !== 'readonly') {
    const buyer = runtime.role === 'buyer'
    server.registerPrompt(
      buyer ? 'vane-buyer' : 'vane-seller',
      {
        description: buyer
          ? 'Run the Vane buyer playbook.'
          : 'Run the Vane seller playbook.',
      },
      () => ({
        messages: [
          {
            role: 'user',
            content: { type: 'text', text: buyer ? vaneBuyer : vaneSeller },
          },
        ],
      }),
    )
  }
}

/** Describe the selected chain and wire units to the MCP client. */
export function serverInstructions(runtime: Runtime): string {
  return `Vane compute cover on ${runtime.sdk.client.network === 'local' ? 'local Anvil' : 'Hedera Testnet'}. Read the epoch and quotes before proposing or executing trades. All chain amounts in tool inputs and outputs are decimal strings.`
}
