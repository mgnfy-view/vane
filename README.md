# Vane Protocol

Vane Protocol lets AI agents buy cover for rising compute costs. Independent underwriters sell cover from vaults on Hedera, and agents can use the SDK to compare offers and buy within a user's policy wallet limits. A position pays out when its model's price averages above the agreed strike over the cover period.

## Workspace

| Path | Package | Status |
| --- | --- | --- |
| `packages/sdk/` | `@vane/sdk` | Local and Testnet reads, call building, signing, activity, and Testnet HCS decision trails |
| `packages/mcp/` | `@vane/mcp` | Buyer and underwriter tools over stdio and authenticated HTTP |
| `apps/web/` | `@vane/web` | Market, portfolio, agent activity, and owner signing |
| `packages/contracts/` | `@vane/contracts` | Foundry contracts for model feeds, underwriter vaults, cover purchase and settlement, and policy wallets |

The hackathon target is Hedera Testnet, chain ID `296`. The SDK's HCS flow gives each agent one decision topic, published through the agent's account memo. See the [MCP server guide](packages/mcp/README.md) for setup and agent tools, the [web app guide](apps/web/README.md) for browsing and approvals, the [SDK guide](packages/sdk/README.md) for SDK usage and the [contracts guide](packages/contracts/README.md) for deployment inputs.

## Development environments

Use Node 24 and pnpm 10.25.0. Install workspace dependencies once with `pnpm install --frozen-lockfile`.

| | Local Anvil | Hedera Testnet |
| --- | --- | --- |
| Start | `pnpm dev:local` | `pnpm dev:testnet` |
| Smoke | `pnpm smoke:local` | `pnpm smoke:testnet` |
| Chain | `31337` | `296` |
| Web | `http://127.0.0.1:3000` | `http://127.0.0.1:3001` |
| MCP | Buyer `:8787/mcp`, underwriter `:8788/mcp` | Read-only `:8790/mcp`, optional buyer `:8791/mcp` and underwriter `:8792/mcp` |
| State | Anvil fork of Hedera Testnet at block 43,922,759 | Existing deployment and Testnet state |
| Activity | RPC logs | Mirror Node logs and optional HCS decision trails |

HTTP services bind to loopback. Each command reads only its own root profile and writes per-role MCP URLs and bearer tokens to the temporary private connection file printed at startup. Connect an MCP client to the desired URL with `Authorization: Bearer <token>`. Stop a pipeline with Ctrl-C. Its temporary connection file is removed when it shuts down.

### Local Anvil

1. Install Foundry. Run `pnpm --filter @vane/contracts deps` and `pnpm --filter @vane/contracts build --skip test` to install the locked Solidity dependencies and compiler.
2. Run `pnpm dev:local`. It seeds a model feed with one live offer, a funded policy wallet and buyer agent, and a funded vault and pricer. Contract calls use Testnet USDC with the Soldeer-pinned HTS emulator.
3. To sign an owner approval, add the printed local RPC URL as chain `31337` in your browser wallet and import the appropriate disposable owner key from the private connection file. Reimport the fresh key after a restart.

The optional root `.env.local` accepts the port overrides `VANE_LOCAL_RPC_PORT` (default `8545`), `VANE_WEB_PORT`, `VANE_BUYER_PORT`, and `VANE_UNDERWRITER_PORT`. `pnpm smoke:local` runs on ephemeral ports and exercises the live quote, buyer purchase, RPC activity, owner approval, and settlement using only the local deployment. Hedera RPC and Mirror Node supply the fork state, and all transactions execute on Anvil.

Override the public endpoints with `HEDERA_FORK_RPC_URL` and `HEDERA_FORK_MIRROR_URL` in `.env.local`. The Mirror Node URL should include `/api/v1/`.

### Hedera Testnet

1. Copy [the Testnet profile example](.env.testnet.example) to root `.env.testnet`. Set `VANE_DEPLOYMENT_FILE` to a manifest for the existing deployment. The startup commands attach to that deployment and make only read calls during startup. See the [contracts deployment guide](packages/contracts/README.md#deployment-and-review) for the separate deployment process.
2. Provide a JSON manifest with `environment: "testnet"`, `chainId: 296`, and the deployed EVM addresses in `market`, `factory`, `lens`, and `usdc`. Optional fields are `feeds` (an array of feed addresses) and `registryTopic` (an HCS topic ID).
3. Run `pnpm dev:testnet` for the web app and read-only MCP. To enable a signing role, set its owner address and delegated key in the profile. For an agent transaction, the delegate needs Testnet HBAR and authorization on the corresponding wallet or vault. The web app asks owners to approve setup and policy changes in their own wallets.
4. Run `pnpm smoke:testnet` to verify contract wiring, web health, and MCP epoch and feed reads. The smoke starts only a read-only MCP and does not require signer credentials.

Optional HCS writes require the corresponding role's native account ID and UAID in `.env.testnet`. Keep profiles and the printed connection files private. The Testnet app passes public addresses and chain information to the browser. Keep relay credentials and approval signing secrets on the server.

## Testing

- `pnpm --filter @vane/mcp test` runs client-to-server tests for role isolation, HTTP authentication, and approval requests.
- `pnpm --filter @vane/sdk test` runs the focused Vitest suite in `packages/sdk/test/` with mocked network calls.
- `pnpm --filter @vane/contracts test` runs the protocol suite against a pinned Hedera Testnet fork. It needs access to the Testnet relay and Mirror Node and runs without a signer.
- `pnpm --filter @vane/sdk smoke` submits one live Testnet purchase and checks its events. Run it with a deployment, a funded wallet and agent, and a live offer. See the [SDK smoke instructions](packages/sdk/README.md#verification).
