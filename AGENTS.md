# Vane Protocol

## Workspace

- Use the Node and pnpm versions pinned in `.node-version` and `package.json`. Install from the root with `pnpm install --frozen-lockfile`.
- Keep the shared SDK in `packages/sdk/`, MCP tools and the private signer in `packages/mcp/`, the Next.js app and shared MCP HTTP routes in `apps/web/`, and Foundry contracts in `packages/contracts/`.
- Use the [TypeScript style skill](.agents/skills/typescript-style/SKILL.md) for TypeScript work. Read the package instructions for the [SDK](packages/sdk/AGENTS.md), [MCP](packages/mcp/AGENTS.md), [web](apps/web/AGENTS.md), or [contracts](packages/contracts/AGENTS.md) before changing or reviewing that package.
- Group related TypeScript functions and types by feature. Keep private helpers next to their callers and preserve package exports and framework entry points.
- Use the [Hedera Consensus Service skill](.agents/skills/hedera-consensus-service/SKILL.md) when working with HCS topics or messages anywhere in the workspace.

## Development

- Use `pnpm dev:local` for a fresh Anvil fork of Hedera Testnet. The shared MCP runs at `/api/mcp` on the web app. Users connect their own browser wallets and can fund them with ETH and USDC through the local dev tools. Smoke commands create their own disposable fixtures.
- Use `pnpm dev:testnet` with an existing Hedera Testnet deployment and the shared MCP. Use Hedera Testnet for deployed environments and as the source for Anvil forks. Run smoke checks on Testnet or its local fork. See the [workspace guide](README.md#development-environments).
- Work on `main` for the hackathon. Make scoped commits when requested and leave `TODOS.md` out unless explicitly included.

## Verification

- Run `pnpm lint` and `pnpm typecheck` for TypeScript and JavaScript changes.
- Keep tests focused on the hackathon workflows and their highest-impact failure paths. Run affected package builds and tests with pnpm filters when the change is scoped.
- For workspace-wide changes, run `pnpm build`, `pnpm test`, and `pnpm format:check` as applicable. Report which checks ran and their outcomes.
