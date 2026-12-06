import { z } from 'zod'

import { explain } from '@vane/sdk'
import { type Decision } from '@vane/sdk/hcs'

import { type Runtime } from './createRuntime.js'
import { buildGasApproval } from './fundingApprovals.js'
import { recordAudit } from './recordAudit.js'
import { reconcileTrade } from './tradeAudit.js'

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
        idempotentHint?: boolean
        openWorldHint: boolean
      }
    },
    run: (input: unknown) => Promise<ReturnType<typeof result>>,
  ): unknown
  registerPrompt(
    name: string,
    config: { description: string },
    run: () => {
      messages: { role: 'user'; content: { type: 'text'; text: string } }[]
    },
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
    effect: 'read' | 'write' | 'destructive'
    /** Route this tool through the shared request-ID journal when available. */
    journalRequest?: boolean
    idempotent?: boolean
    run: (input: z.output<Schema>, requestId?: string) => unknown
    reconcileDecision?: (
      input: z.output<Schema>,
    ) =>
      | Pick<Decision, 'kind' | 'epoch' | 'summary' | 'data'>
      | Promise<Pick<Decision, 'kind' | 'epoch' | 'summary' | 'data'>>
  },
): void {
  const { name, description, schema, run, effect, reconcileDecision } = tool
  const { network: environment, chain } = runtime.sdk.client
  const context = { environment, chainId: chain.id }
  const sharedWrite = tool.journalRequest ? runtime.sharedWrite : undefined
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
        readOnlyHint: effect === 'read',
        destructiveHint: effect === 'destructive',
        ...(effect !== 'read' && { idempotentHint: tool.idempotent ?? false }),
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
          const parsed = parameters as z.output<Schema>
          output = await sharedWrite(
            id,
            name,
            parameters,
            async () => run(parsed, id),
            undefined,
            runtime.decisionTrail && reconcileDecision
              ? async (tx, success) => {
                  try {
                    if (!success)
                      return name === 'post_prices'
                        ? {
                            audit: await reconcileTrade(
                              runtime,
                              'reprice',
                              id,
                              tx,
                              false,
                            ),
                          }
                        : {}
                    const decision = await reconcileDecision(parsed)
                    if (decision.kind === 'reprice')
                      return {
                        audit: await reconcileTrade(
                          runtime,
                          'reprice',
                          id,
                          tx,
                          true,
                        ),
                      }
                    return {
                      audit: await recordAudit(runtime, {
                        ...decision,
                        tx,
                      }),
                    }
                  } catch {
                    return { audit: { status: 'unconfirmed' } }
                  }
                }
              : undefined,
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
        const failure = runtime.playbook ? publicFailure(reason) : reason
        return result({ ...context, ok: false, error: failure }, true)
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

function publicFailure({ code, sentence, data }: ReturnType<typeof explain>) {
  if (code === 'Error' || code === 'reverted' || code === 'unknown')
    return {
      code: code === 'Error' ? 'reverted' : code,
      sentence: 'The Vane call could not be completed.',
    }

  if (
    data &&
    typeof data === 'object' &&
    'hash' in data &&
    typeof data.hash === 'string' &&
    /^0x[\da-f]{64}$/i.test(data.hash)
  )
    return { code, sentence, data: { hash: data.hash } }
  return { code, sentence }
}
