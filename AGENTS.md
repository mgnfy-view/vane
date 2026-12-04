# Vane Protocol

## Workspace

- Use the Node and pnpm versions pinned in `.node-version` and `package.json`. Install from the root with `pnpm install --frozen-lockfile`.
- Keep the shared SDK in `packages/sdk/`, the MCP server in `packages/mcp/`, the web app in `apps/web/`, and the Hedera contracts in `packages/contracts/`. The hackathon target is Hedera Testnet. Use the root development commands for isolated local and Testnet setup. See the [workspace guide](README.md#development-environments).
- Use the [TypeScript style skill](.agents/skills/typescript-style/SKILL.md) for TypeScript work. Read the package instructions for the [SDK](packages/sdk/AGENTS.md), [MCP](packages/mcp/AGENTS.md), [web](apps/web/AGENTS.md), or [contracts](packages/contracts/AGENTS.md) before changing or reviewing that package.
- Use the [Hedera Consensus Service skill](.agents/skills/hedera-consensus-service/SKILL.md) when working with HCS topics or messages anywhere in the workspace.

## Verification

- Run `pnpm lint` and `pnpm typecheck` for TypeScript and JavaScript changes.
- Keep tests focused on the hackathon workflows and their highest-impact failure paths. Run the affected package's test suite for scoped changes.
- For workspace-wide changes, run `pnpm build`, `pnpm test`, and `pnpm format:check` as applicable. Report which checks ran and their outcomes.
