import { type Address, parseAbi } from 'viem'

/** Canonical ERC-8004 Identity Registry on Hedera Testnet. */
export const agentIdentityRegistry: Address =
  '0x8004A818BFB912233c491871b3d84c89A494BD9e'

/** Registry methods and events used to manage Vane identities. */
export const agentIdentityAbi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'function setAgentURI(uint256 agentId, string newURI)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
  'event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy)',
])

/** Prefix for an inline Base64 registration document. */
export const agentIdentityUriPrefix = 'data:application/json;base64,'

/** Canonical role-specific titles, descriptions, and on-chain account services. */
export const agentIdentityRoles = {
  buyer: {
    name: 'Vane Buyer Agent',
    description: 'Buys compute price cover through a Vane policy wallet.',
    accountService: 'vaneWallet',
  },
  underwriter: {
    name: 'Vane Underwriter Agent',
    description: 'Prices compute cover through a Vane underwriter vault.',
    accountService: 'vaneVault',
  },
} as const
