import { getAddress } from 'viem'
import { z } from 'zod'

import {
  agentIdentityRoles,
  agentIdentityUriPrefix,
} from './constants/agentIdentity.js'
import { vaneLocal } from './constants/networks.js'
import {
  type AgentIdentity,
  encodeAgentIdentityUri,
} from './encodeAgentIdentityUri.js'

// ==================== Constants ====================

const endpoint = z.object({ endpoint: z.string() })
const document = z.object({
  name: z.string(),
  services: z.tuple([endpoint, endpoint, endpoint, endpoint]),
})

// ==================== Action ====================

/** Decode a canonical Vane registration URI, or return undefined for other metadata. */
export function decodeAgentIdentityUri(uri: string): AgentIdentity | undefined {
  if (!uri.startsWith(agentIdentityUriPrefix)) return undefined

  try {
    const binary = atob(uri.slice(agentIdentityUriPrefix.length))
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const {
      name,
      services: [mcp, topic, account, delegate],
    } = document.parse(JSON.parse(json))
    const role =
      name === agentIdentityRoles.buyer.name ? 'buyer' : 'underwriter'
    const identity: AgentIdentity = {
      role,
      mcpUrl: mcp.endpoint,
      ...(account.endpoint.startsWith(`eip155:${vaneLocal.id}:`)
        ? { chainId: vaneLocal.id }
        : {}),
      topicId: topic.endpoint.split('/').at(-1) ?? '',
      account: getAddress(account.endpoint.split(':').at(-1) ?? ''),
      delegate: getAddress(delegate.endpoint.split(':').at(-1) ?? ''),
    }

    // A round trip verifies the full document, including the field set and chain identifiers.
    return encodeAgentIdentityUri(identity) === uri ? identity : undefined
  } catch {
    return undefined
  }
}
