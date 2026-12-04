import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type z } from 'zod'

import { explain } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'

/** Register a validated Vane tool with JSON-safe amounts and sanitized failures. */
export function registerTool<Schema extends z.ZodObject>(
  server: McpServer,
  runtime: Runtime,
  tool: {
    name: string
    description: string
    schema: Schema
    access: 'read' | 'write' | 'approval'
    run: (input: z.output<Schema>) => unknown
  },
): void {
  const { name, description, schema, run, access } = tool
  const { network: environment, chain } = runtime.sdk.client
  const context = { environment, chainId: chain.id }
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
          ...context,
          ok: true,
          result: await run(input as z.output<Schema>),
        })
      } catch (error) {
        const { code, sentence, data } = explain(error)
        return result(
          { ...context, ok: false, error: { code, sentence, data } },
          true,
        )
      }
    },
  )
}

function result(body: Record<string, unknown>, isError = false) {
  const text = JSON.stringify(body, (_, value: unknown) =>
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
