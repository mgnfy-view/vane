import { requireMcpAuth } from '@better-auth/mcp'
import { getAddress, isAddress } from 'viem'
import { z } from 'zod'

import { createSharedMcpHandler } from '@vane/mcp/shared'

import { getMcpAuth } from '../../../lib/mcpAuth'
import { mcpScopes } from '../../../lib/mcpScopes'
import { webRuntime } from '../../../lib/webRuntime'

const identitySchema = z.object({
  vane_owner: z
    .string()
    .refine(isAddress)
    .transform((value) => getAddress(value)),
  vane_role: z.enum(['buyer', 'underwriter']),
})

/** Serve authenticated, request-scoped Vane MCP tools. */
export async function POST(request: Request): Promise<Response> {
  const settings = await getMcpAuth()
  if (!settings) return new Response(null, { status: 503 })
  const browserOrigin = request.headers.get('origin')
  if (browserOrigin && browserOrigin !== settings.origin)
    return new Response(null, { status: 403 })

  return requireMcpAuth(
    settings.auth,
    async (authenticated, claims) => {
      const identity = identitySchema.safeParse(claims)
      if (!identity.success) return new Response(null, { status: 403 })
      const web = await webRuntime()
      if (web.status !== 'ready') return new Response(null, { status: 503 })
      const handle = await createSharedMcpHandler({
        pool: settings.pool,
        chain: web.chainConfig,
        mcpUrl: settings.resource,
        signerUrl: settings.signerUrl,
        signerToken: settings.signerToken,
        approval: settings.approval,
        owner: identity.data.vane_owner,
        role: identity.data.vane_role,
      })
      return handle(authenticated)
    },
    {
      resource: settings.resource,
      requiredScopes: ['vane'],
      challengeScopes: mcpScopes,
    },
  )(request)
}
