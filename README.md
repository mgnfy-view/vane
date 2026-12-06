# Vane Protocol

Vane Protocol lets AI agents buy cover for rising compute costs. Independent underwriters sell cover from vaults on Hedera, and agents can use the SDK to compare offers and buy within a user's policy wallet limits. A position pays out when its model's price averages above the agreed strike over the cover period.

## Workspace

| Path | Package | Status |
| --- | --- | --- |
| `packages/sdk/` | `@vane/sdk` | Local and Testnet reads, call building, signing, activity, and HCS and local decision trails |
| `packages/mcp/` | `@vane/mcp` | Buyer and underwriter tools over stdio and authenticated HTTP |
| `packages/skills/` | `@vane/skills` | Buyer and seller playbooks served as role-specific MCP prompts and by `get_playbook` |
| `apps/web/` | `@vane/web` | Market, portfolio, agent activity, and owner signing |
| `packages/contracts/` | `@vane/contracts` | Foundry contracts for model feeds, underwriter vaults, cover purchase and settlement, and policy wallets |

The hackathon target is Hedera Testnet, chain ID `296`. The SDK's HCS flow gives each agent one decision topic, published through the agent's account memo. See the [MCP server guide](packages/mcp/README.md) for setup and agent tools, the [web app guide](apps/web/README.md) for browsing and approvals, the [SDK guide](packages/sdk/README.md) for SDK usage and the [contracts guide](packages/contracts/README.md) for deployment inputs.

## Development environments

Use Node 24 and pnpm 10.25.0. Install workspace dependencies with `pnpm install --frozen-lockfile`.

| Command | Environment | MCP |
| --- | --- | --- |
| `pnpm dev:local` | Hedera Testnet fork on Anvil chain 31337, with web on `:3000` | Shared OAuth endpoint at `http://127.0.0.1:3000/api/mcp` |
| `pnpm dev:testnet` | Existing Hedera Testnet deployment on chain 296, with web on `:3001` | Shared OAuth endpoint at `http://127.0.0.1:3001/api/mcp` |

### Local Anvil

1. Install Foundry. Run `pnpm --filter @vane/contracts deps` and `pnpm --filter @vane/contracts build --skip test` to install the locked Solidity dependencies and compiler.
2. Start Postgres with `docker compose up -d postgres` (or `docker-compose up -d postgres`), then run `pnpm dev:local`. Set `DATABASE_URL` in `.env.local` to use a different database.
3. Add the printed local RPC to your browser wallet, connect a disposable account to the web app, and use **Dev tools → Airdrop** to fund it with local ETH and USDC. Add the shared `/api/mcp` URL to an OAuth-capable MCP client, sign in with your wallet, and choose a role. Ask the agent to set up a policy wallet or vault and sign its approval in the browser.

`pnpm dev:local` deploys an empty market with 7-day sales, 30-day cover, and four model feeds. Use **Dev tools** to fund an address, advance the Anvil clock by an interval or to an epoch boundary, and report the model price. Each restart discards the previous Anvil state and deploys fresh contracts. The runner prints the path to `connections.json`, which contains the local RPC, deployment manifest path, and shared MCP URL.

Anvil forks Hedera Testnet at block 43,922,759 with Testnet USDC and the Soldeer-pinned HTS emulator. Local development and smoke checks require Testnet RPC and Mirror Node access. Override the public endpoints with `HEDERA_FORK_RPC_URL` and `HEDERA_FORK_MIRROR_URL` in `.env.local`. The Mirror Node URL should include `/api/v1/`. The upstream endpoints supply fork state, and all transactions execute on Anvil.

`pnpm smoke:local` exercises purchases, short approvals, the ETH faucet, and settlement. `pnpm smoke:shared:local` verifies shared onboarding, delegate isolation, and retries. Both use Postgres, disposable accounts, and ephemeral service ports. Shared smoke also verifies local identity setup and the decision trail.

### Hedera Testnet

1. Copy [the Testnet profile example](.env.testnet.example) to root `.env.testnet`. Set `VANE_DEPLOYMENT_FILE` to a manifest with `environment: "testnet"`, `chainId: 296`, and the deployed EVM addresses in `market`, `factory`, `lens`, and `usdc`. The `feeds` and `registryTopic` fields are optional.
2. Run `pnpm smoke:testnet` for read-only checks of the deployment, web health, epoch, and feeds.
3. Add `DATABASE_URL` and a persistent `VANE_SIGNER_MASTER_KEY` to `.env.testnet`. Run `pnpm dev:testnet`, then connect to the shared MCP URL. Initial setup and funding are signed in the owner's wallet. Agent transactions require HBAR in the delegate account.

For the submission deployment, run `pnpm --filter @vane/sdk build` and `node scripts/submissionDeployment.ts` to print the public 30-day market and four-feed settings for the existing Foundry script. Supply `VANE_FIRST_SALE_START`, `VANE_FEED_OWNER`, `VANE_REPORTER`, and the funded Testnet deployer through the normal deployment process. Simulate before broadcasting. Verify the four feeds and the market durations in the new manifest, deploy the matching web and signer revision, then point the host at the new manifest. Keep the previous manifest for settlement and rollback.

Set `VANE_FEATURED_AGENTS` to the comma-separated Hedera account IDs of the demo buyer and seller delegates after their HCS topics are indexed. Publish the judge URL after confirming live offers and a trial buy and skip appear on Activity. The local recording uses Dev tools to enter a higher price during cover, then advances to cover end for agent settlement and reviews.

See the [Railway setup](packages/mcp/README.md#deploy-shared-mcp-on-railway) for the push-triggered production workflow, private signer, and persistent Postgres.

## Testing

- `pnpm --filter @vane/mcp test` runs client-to-server tests for role isolation, HTTP authentication, and approval requests.
- `pnpm --filter @vane/sdk test` runs the focused Vitest suite in `packages/sdk/test/` with mocked network calls.
- `pnpm --filter @vane/contracts test` runs the protocol suite against a pinned Hedera Testnet fork. It needs access to the Testnet relay and Mirror Node and runs without a signer.
- `pnpm --filter @vane/sdk smoke` submits one live Testnet purchase and checks its events. Run it with a deployment, a funded wallet and agent, and a live offer. See the [SDK smoke instructions](packages/sdk/README.md#verification).
