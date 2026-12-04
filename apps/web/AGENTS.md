# Vane Web

- Apply the [TypeScript style skill](../../.agents/skills/typescript-style/SKILL.md) to the Next.js App Router workspace.
- Use `@vane/sdk` for protocol state, calldata descriptions, simulated transactions, and receipts. Keep environment parsing and the MCP approval verifier on the server.
- Use the connected owner wallet to sign. Keep HMAC credentials and agent signing keys out of browser data and logs.
- Preserve the relay block-hash check when changing approvals. The local Anvil fixture and Hedera Testnet both use chain ID 296.
- Run `pnpm --filter @vane/web build` and `pnpm --filter @vane/web test` after changing the UI or approval routes.
