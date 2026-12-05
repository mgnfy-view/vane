import assert from 'node:assert/strict'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'

import { type Network, networks } from '@vane/sdk'

/** Connect to an explicit role and assert the environment on each response. */
export async function connectMcp(parameters: {
  readonly url: string
  readonly token: string
  readonly network: Network
}): Promise<McpConnection> {
  const envelope = z.object({
    environment: z.string(),
    chainId: z.number(),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.unknown().optional(),
  })
  const { url, token, network } = parameters
  const client = new Client({ name: 'vane-dev', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  })
  try {
    await client.connect(transport, { timeout: 10_000 })
  } catch (error) {
    await client.close()
    throw error
  }

  return {
    async call(name, args = {}) {
      const result = await client.callTool(
        { name, arguments: args },
        undefined,
        { timeout: 25_000 },
      )
      const response = envelope.parse(result.structuredContent)
      assert.equal(
        response?.environment,
        network,
        `${name} returned the wrong environment`,
      )
      assert.equal(
        response?.chainId,
        networks[network].chain.id,
        `${name} returned the wrong chain`,
      )
      assert.equal(
        response?.ok,
        true,
        `${name} failed: ${JSON.stringify(response?.error)}`,
      )
      return response.result
    },
    async tools() {
      return (await client.listTools(undefined, { timeout: 10_000 })).tools.map(
        ({ name }) => name,
      )
    },
    async prompt(name) {
      const { messages } = await client.getPrompt({ name }, { timeout: 10_000 })
      const [message] = messages
      assert.equal(messages.length, 1)
      assert(message?.content.type === 'text')
      return message.content.text
    },
    close: () => client.close(),
  }
}

/** Bound MCP smoke connection. */
export type McpConnection = {
  readonly call: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<unknown>
  readonly tools: () => Promise<string[]>
  readonly prompt: (name: string) => Promise<string>
  readonly close: () => Promise<void>
}
