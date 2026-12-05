import { type Address, getAddress, zeroAddress } from 'viem'

import {
  agentIdentityRoles,
  agentIdentityUriPrefix,
} from './constants/agentIdentity.js'
import { localTopicSchema } from './constants/auditMessageSchemas.js'
import { hederaEntityIdSchema } from './constants/decisionTopic.js'
import { hederaTestnet, vaneLocal } from './constants/networks.js'
import { makeLinks } from './makeLinks.js'

// ==================== Types ====================

/** Public fields stored in a Vane ERC-8004 identity on Hedera Testnet. */
export type AgentIdentity = {
  /** Vane role operated by the delegate. */
  readonly role: keyof typeof agentIdentityRoles
  /** Public MCP service URL. */
  readonly mcpUrl: string
  /** Decision audit topic as a Hedera entity ID. */
  readonly topicId: string
  /** Set for an identity registered on the Anvil fork. */
  readonly chainId?: typeof vaneLocal.id
  /** Buyer policy wallet or underwriter vault EVM address. */
  readonly account: Address
  /** EVM address authorized to operate that wallet or vault. */
  readonly delegate: Address
}

// ==================== Action ====================

/** Encode a compact, inline ERC-8004 registration document for a Vane role. */
export function encodeAgentIdentityUri(identity: AgentIdentity): string {
  const {
    role,
    mcpUrl,
    topicId,
    account,
    delegate,
    chainId = hederaTestnet.id,
  } = identity
  if (!Object.hasOwn(agentIdentityRoles, role))
    throw new TypeError('Expected a Vane agent role')
  const mcp = new URL(mcpUrl)
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(mcp.hostname)
  if (
    !/^https?:\/\//u.test(mcpUrl) ||
    (mcp.protocol === 'http:' && !isLoopback) ||
    /[\s\\]/u.test(mcpUrl) ||
    mcp.username ||
    mcp.password ||
    mcpUrl.includes('#')
  )
    throw new TypeError(
      'Expected an HTTPS or loopback MCP URL without credentials or a fragment',
    )
  const isLocal = chainId === vaneLocal.id
  const topic = isLocal ? localTopicSchema : hederaEntityIdSchema
  if (!topic.safeParse(topicId).success)
    throw new TypeError('Expected a decision topic ID for the identity network')

  const { name, description, accountService } = agentIdentityRoles[role]
  const json = JSON.stringify({
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name,
    description,
    services: [
      { name: 'MCP', endpoint: mcpUrl },
      isLocal
        ? { name: 'Local trail', endpoint: topicId }
        : { name: 'HCS', endpoint: makeLinks().topic(topicId) },
      { name: accountService, endpoint: caip10(account, chainId) },
      { name: 'delegate', endpoint: caip10(delegate, chainId) },
    ],
  })
  let binary = ''
  for (const byte of new TextEncoder().encode(json))
    binary += String.fromCharCode(byte)
  return `${agentIdentityUriPrefix}${btoa(binary)}`
}

// ==================== Internal helpers ====================

function caip10(address: Address, chainId: number): string {
  const normalized = getAddress(address)
  if (normalized === zeroAddress)
    throw new TypeError('Expected a nonzero agent identity address')
  return `eip155:${chainId}:${normalized}`
}
