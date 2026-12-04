import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type z } from 'zod'

import { explain, networks } from '@vane/sdk'

/** Register a validated Vane tool with JSON-safe amounts and sanitized failures. */
export function registerTool<Schema extends z.ZodObject>(
  server: McpServer,
  tool: {
    name: string
    description: string
    schema: Schema
    access: 'read' | 'write' | 'approval'
    run: (input: z.output<Schema>) => unknown
  },
): void {
  const { name, description, schema, run, access } = tool
  const inputSchema: z.ZodObject = schema
  server.registerTool(
    name,
    {
      description,
      inputSchema,
      annotations: {
        readOnlyHint: access !== 'write',
        destructiveHint: access === 'write',
        idempotentHint: access !== 'write',
        openWorldHint: true,
      },
    },
    async (input: unknown) => {
      try {
        // MCP applies this tool’s exact schema before dispatching its callback.
        return result({
          ok: true,
          result: await run(input as z.output<Schema>),
        })
      } catch (error) {
        const { code, sentence, data } = explain(error)
        return result({ ok: false, error: { code, sentence, data } }, true)
      }
    },
  )
}

function result(body: Record<string, unknown>, isError = false) {
  const text = JSON.stringify(
    { chainId: networks.testnet.chain.id, ...body },
    (_, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
  )
  // The serialized value is always an object envelope.
  const structuredContent = JSON.parse(text) as Record<string, unknown>
  return {
    structuredContent,
    content: [{ type: 'text' as const, text }],
    isError,
  }
}
