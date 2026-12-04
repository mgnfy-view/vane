# Vane Protocol

Vane Protocol lets AI agents buy cover for rising compute costs. Independent underwriters sell cover from vaults on Hedera, and agents use Vane MCP to compare offers and buy within a user's policy wallet limits. A position pays out when its model's price averages above the agreed strike over the cover period.

## Workspace

| Path | Package | Planned responsibility |
| --- | --- | --- |
| `apps/mcp/` | `@vane/mcp` | MCP server for buyers, vault owners, and pricers over stdio and HTTP |
| `apps/dashboard/` | `@vane/dashboard` | Next.js dashboard for activity, approvals, positions, and market data |
| `packages/contracts/` | `@vane/contracts` | Foundry project for model feeds, underwriter vaults, cover settlement, and policy wallets |

Any compatible MCP client can connect to Vane MCP and use the tools its role allows. A first-party buyer or pricing agent can connect through the same interface.

Solidity sources, tests, and deployment scripts live under `packages/contracts/`. See the [contracts guide](packages/contracts/README.md) for the Hedera integration, contract flows, and deployment inputs.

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

The build and test commands run package scripts recursively. Soldeer installs `forge-std`, OpenZeppelin Contracts, Hiero Contracts, and Hedera Forking from `packages/contracts/soldeer.lock` and generates `remappings.txt`. Foundry fetches Solidity 0.8.28 on the first compile and targets the Prague EVM. The contract integration tests use a Hedera mainnet fork with public RPC and Mirror Node access. They require no Hedera account or API keys.

From `packages/contracts/`, run `make deps`, `make build`, `make test`, `make fmt`, or `make fmt-check` to work directly with Foundry.

Run `pnpm lint` from the root to check TypeScript and JavaScript with Oxlint. The command respects `.gitignore` and fails on warnings and errors.
