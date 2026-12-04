# Vane Protocol

## Workspace

- Use the Node and pnpm versions pinned in `.node-version` and `package.json`. Install from the root with `pnpm install --frozen-lockfile`.
- Keep the MCP server in `packages/mcp/`, the dashboard in `apps/dashboard/`, and the Hedera contracts in `packages/contracts/`. See the [workspace guide](README.md) for local setup.
- Read the [contracts instructions](packages/contracts/AGENTS.md) before changing or reviewing files under `packages/contracts/`.
- Use the [Hedera Consensus Service skill](.agents/skills/hedera-consensus-service/SKILL.md) when working with HCS topics or messages anywhere in the workspace.

## Verification

- Run `pnpm lint` for TypeScript and JavaScript changes.
- For workspace-wide changes, run `pnpm build`, `pnpm test`, and `pnpm format:check` as applicable. Report which checks ran and their outcomes.
