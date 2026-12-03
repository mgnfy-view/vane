# Vane Protocol

Vane Protocol lets AI agents buy cover for rising compute costs. Independent underwriters sell cover from vaults on Hedera, and agents use Vane MCP to compare offers and buy within a user's policy wallet limits. Cover pays out when a model or basket price index averages above the agreed strike over the cover period.

## Workspace

| Path | Package | Planned responsibility |
| --- | --- | --- |
| `apps/mcp/` | `@vane/mcp` | MCP server for buyers, vault owners, and pricers over stdio and HTTP |
| `apps/dashboard/` | `@vane/dashboard` | Next.js dashboard for activity, approvals, positions, and market data |
| `packages/contracts/` | `@vane/contracts` | Foundry project for model feeds, basket indices, underwriter vaults, cover settlement, and policy wallets |

Any compatible MCP client can connect to Vane MCP and use the tools its role allows. A first-party buyer or pricing agent can connect through the same interface.

The workspace currently provides the package boundaries, a shared TypeScript baseline, and a Foundry project. Solidity sources, tests, and deployment scripts live under `packages/contracts/src/`, `packages/contracts/test/`, and `packages/contracts/script/`, respectively.

## Local setup

Use Node 24, pnpm 10.25.0, Foundry, and Make. The Node version is recorded in `.node-version`. If you use Corepack, run `corepack enable pnpm` once to select the pnpm version from `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm --filter @vane/contracts deps
pnpm -r list --depth -1
pnpm build
pnpm lint
pnpm test
pnpm format:check
```

The build and test commands run package scripts recursively. Soldeer installs the locked `forge-std` and OpenZeppelin Contracts dependencies and generates `packages/contracts/remappings.txt`. Foundry fetches Solidity 0.8.28 on the first compile and targets the Prague EVM. Local setup requires no Hedera account or API keys.

From `packages/contracts/`, run `make deps`, `make build`, `make test`, `make fmt`, or `make fmt-check` to work directly with Foundry.

Run `pnpm lint` from the root to check TypeScript and JavaScript with Oxlint. The command respects `.gitignore` and fails on warnings and errors.
