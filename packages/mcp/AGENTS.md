# Vane MCP

- Apply the [TypeScript style skill](../../.agents/skills/typescript-style/SKILL.md) when working on the MCP package. Use the shared SDK for Vane chain operations.
- Register tools by workflow or role. The Next.js `/api/mcp` route authenticates the OAuth grant with Better Auth and passes the verified owner and role into the shared MCP handler. Standalone tools use their explicit process config.
- Keep delegate keys in the private signer for shared MCP. The owner creates or configures a wallet or vault by signing an approval. The app stores signed approval requests in Postgres and serves them at `/sign/<approval-id>`.
- Keep shared writes scoped to the authenticated owner and role. Reuse a write's UUID `requestId` after a pending receipt or a gas or USDC funding approval. Preserve the transaction journal's recovery and deduplication.
- Use the [SDK's Testnet setup and decision logging](../sdk/README.md#set-up-an-audit-topic-and-record-a-decision-from-node) for Testnet audit features. ERC-8004 identity setup belongs to Testnet agent bootstrap. Discover the agent's decision topic through its account memo.
