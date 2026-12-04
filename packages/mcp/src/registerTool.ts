import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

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
    access: 'read' | 'write' | 'approval' | 'setup'
    run: (input: z.output<Schema>) => unknown
  },
): void {
  const { name, description, schema, run, access } = tool
  const { network: environment, chain } = runtime.sdk.client
  const context = { environment, chainId: chain.id }
  const sharedWrite = access === 'write' ? runtime.sharedWrite : undefined
  const inputSchema: z.ZodObject = sharedWrite
    ? schema.extend({
        requestId: z
          .uuid()
          .describe('Stable request ID. Reuse it when retrying this action.'),
      })
    : schema
  server.registerTool(
    name,
    {
      description,
      inputSchema,
      annotations: {
        readOnlyHint: access === 'read' || access === 'approval',
        destructiveHint: access === 'write',
        idempotentHint: access !== 'write',
        openWorldHint: true,
      },
    },
    async (input: unknown) => {
      try {
        const output = sharedWrite
          ? await runShared(input, sharedWrite, name, run)
          : // MCP applies this tool's exact schema before dispatching its callback.
            await run(input as z.output<Schema>)
        return result({
          ...context,
          ok: true,
          result: output,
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

async function runShared<Input>(
  input: unknown,
  sharedWrite: NonNullable<Runtime['sharedWrite']>,
  name: string,
  run: (input: Input) => unknown,
) {
  // MCP has validated both the UUID and the original tool fields.
  const { requestId, ...parameters } = input as { requestId: string } & Record<
    string,
    unknown
  >
  return sharedWrite(requestId, name, parameters, async () =>
    run(parameters as Input),
  )
}
