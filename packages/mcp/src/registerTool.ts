import { z } from 'zod'

import { explain } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import { buildGasApproval } from './fundingApprovals.js'

/** Tool registration shared by the standalone and shared MCP SDK versions. */
export type ToolServer = {
  registerTool(
    name: string,
    config: {
      description: string
      inputSchema: z.ZodObject
      annotations: {
        readOnlyHint: boolean
        destructiveHint: boolean
        idempotentHint: boolean
        openWorldHint: boolean
      }
    },
    run: (input: unknown) => Promise<ReturnType<typeof result>>,
  ): unknown
}

/** Register a validated Vane tool with JSON-safe amounts and sanitized failures. */
export function registerTool<Schema extends z.ZodObject>(
  server: ToolServer,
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
      let requestId: string | undefined
      try {
        // MCP validates the exact tool schema before dispatch, including the request ID for shared writes.
        let output: unknown
        if (sharedWrite) {
          const { requestId: id, ...parameters } = input as z.output<Schema> & {
            requestId: string
          }
          requestId = id
          output = await sharedWrite(id, name, parameters, async () =>
            run(parameters as z.output<Schema>),
          )
        } else {
          output = await run(input as z.output<Schema>)
        }
        return result({
          ...context,
          ok: true,
          result: output,
        })
      } catch (error) {
        const reason = explain(error)
        if (requestId !== undefined && reason.code === 'delegateUnfunded') {
          const approval = await buildGasApproval(runtime, reason.data)
          if (approval) {
            return result({
              ...context,
              ok: true,
              result: { ...approval, reason, retryRequestId: requestId },
            })
          }
        }
        return result({ ...context, ok: false, error: reason }, true)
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
