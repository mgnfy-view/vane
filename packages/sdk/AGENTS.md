# Vane SDK

- Apply the [TypeScript style skill](../../.agents/skills/typescript-style/SKILL.md) when creating, modifying, or reviewing SDK code.
- Keep `@vane/sdk` browser-safe. Put native Hedera SDK imports and HCS operations under the Node-only `@vane/sdk/hcs` entry point.
- Keep local SDK calls on Anvil chain 31337 and Testnet calls on chain 296. On Testnet, use the agent account memo to discover its HCS topic and publish the profile at sequence 1. See the [SDK HCS guide](README.md#set-up-an-audit-topic-and-record-a-decision-from-node).
- Regenerate `src/abis/` from Foundry artifacts with `pnpm --filter @vane/sdk abis:generate`. Run `pnpm --filter @vane/sdk abis:check` to verify the generated files against the artifacts.
- Keep focused Vitest tests and fixtures in `test/`. Prioritize purchase and approval safety, setup recovery, and event delivery. Run `pnpm --filter @vane/sdk test` for SDK changes.
- Use the [Testnet smoke script](scripts/sdk-smoke.ts) for live purchase verification with a configured deployment and funded Testnet agent.
