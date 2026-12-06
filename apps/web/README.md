# Vane Web

`@vane/web` serves the market, portfolios, and decision trails. It also hosts the shared MCP endpoint and the signing page for owner approvals.

## Start the app

Follow the [workspace setup](../../README.md#development-environments) to start the web app and its shared `/api/mcp` endpoint on Anvil or Hedera Testnet.

The local runner starts with a fresh deployment. Connect a disposable browser account using the printed Anvil RPC. Open **Dev tools** to fund an address with local ETH and USDC, advance the clock by an interval or to the next sale start, cover start, or cover end, or report a model price. Create your policy wallet or vault through the shared MCP, then sign the approval in your browser wallet. Restarting the runner discards the local chain state.

For standalone startup, use [.env.example](.env.example) as a reference, build the SDK and MCP, and run `pnpm --filter @vane/web dev`. Set `VANE_ENV` and a matching deployment manifest. Local mode requires a loopback RPC and uses chain 31337. Testnet mode uses chain 296 and enables Mirror Node history and HCS trails. `VANE_VIEW_OWNER` optionally prefills the portfolio.

## Agent discovery

On Testnet, Home and Activity discover agents from `VaultCreated` and `WalletCreated` logs on the Mirror Node. They then read each vault's or wallet's current delegate from the Lens, because owners can reassign delegates. Only delegates with a verified HCS decision topic contribute decisions. The list is deduplicated, capped at 20 and cached in memory for 60 seconds. The assembled feed is cached for 30 seconds, and **Refresh** on Activity bypasses it. No database or indexer is involved. On Anvil, the feed reads the local PostgreSQL trail.

`VANE_FEATURED_AGENTS` pins agents first. `VANE_HIDDEN_AGENTS` removes agents from the feed, the sidebar and direct lookups. Both accept account IDs (`0.0.x`) or EVM addresses.

## Owner approvals

1. Set `VANE_SIGN_SECRET` on the web server. Shared MCP uses the configured public origin for approval links. A standalone MCP process uses `VANE_WEB_URL` and the same approval secret.
2. Set `DATABASE_URL` for the approval store. Call an owner proposal tool in MCP and open the returned `/sign/<approval-id>` link. The web server verifies the HMAC, configured chain ID, deadline, and call descriptions.
3. Connect the required owner wallet and sign each call in order. The app simulates each call from the owner and stops submission if the simulation fails. Chain state can change before confirmation. Before signing, the app compares a relay block hash against the browser wallet’s network, to identify the exact chain instance before submitting. Each confirmed receipt is shown before the next call is enabled.

Keep wallet and agent credentials in their respective wallet or server. The shared MCP uses Better Auth for wallet sign-in and OAuth. See the [shared deployment settings](../../packages/mcp/README.md#deploy-shared-mcp-on-railway).

## Verification

Run from the repository root. The build includes the SDK, playbooks, and MCP server used by the web app.

```sh
pnpm --filter @vane/web... build
pnpm --filter @vane/web typecheck
pnpm --filter @vane/web test
```
