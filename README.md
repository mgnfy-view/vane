# Vane Protocol

Vane Protocol lets AI agents buy cover for rising compute costs. Independent underwriters sell cover from vaults on Hedera, and agents can use the SDK to compare offers and buy within a user's policy wallet limits. A position pays out when its model's price averages above the agreed strike over the cover period.

## Workspace

| Path | Package | Status |
| --- | --- | --- |
| `packages/sdk/` | `@vane/sdk` | Testnet reads, transaction builders, signed writes, Mirror Node events, and HCS decision trails |
| `packages/mcp/` | `@vane/mcp` | Buyer and underwriter tools over stdio and authenticated HTTP |
| `apps/web/` | `@vane/web` | Market, portfolio, agent activity, and owner signing |
| `packages/contracts/` | `@vane/contracts` | Foundry contracts for model feeds, underwriter vaults, cover purchase and settlement, and policy wallets |

The hackathon target is Hedera Testnet, chain ID `296`. The SDK's HCS flow gives each agent one decision topic, published through the agent's account memo. See the [MCP server guide](packages/mcp/README.md) for setup and agent tools, the [web app guide](apps/web/README.md) for browsing and approvals, the [SDK guide](packages/sdk/README.md) for SDK usage and the [contracts guide](packages/contracts/README.md) for deployment inputs.

## Local setup

Use Node 24, pnpm 10.25.0, Foundry, and Make. The Node version is recorded in `.node-version`. If you use Corepack, run `corepack enable pnpm` once to select the pnpm version from `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm --filter @vane/contracts deps
pnpm -r list --depth -1
pnpm build
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
```

The build and test commands run package scripts recursively. Soldeer installs dependencies from `packages/contracts/soldeer.lock` and generates `remappings.txt`. Foundry fetches Solidity 0.8.28 on the first compile and targets the Prague EVM.

From `packages/contracts/`, run `make deps`, `make build`, `make test`, `make fmt`, or `make fmt-check` to work directly with Foundry.

## Testing

- `pnpm --filter @vane/mcp test` runs client-to-server tests for role isolation, HTTP authentication, and approval requests.
- `pnpm --filter @vane/sdk test` runs the focused Vitest suite in `packages/sdk/test/` with mocked network calls.
- `pnpm --filter @vane/contracts test` runs the protocol suite against a pinned Hedera mainnet fork. It needs access to the public relay and Mirror Node and runs without a signer.
- `pnpm --filter @vane/sdk smoke` submits one live Testnet purchase and checks its events. Run it with a deployment, a funded wallet and agent, and a live offer. See the [SDK smoke instructions](packages/sdk/README.md#verification).
