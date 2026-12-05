# Vane Web

The web app shows the compute cover market, buyer and underwriter portfolios, recent purchases and settlements, and public agent decision trails. Owner transactions start from an MCP approval link.

## Start the app

Run `pnpm dev:local` from the repository root for the Anvil app on port 3000 and shared MCP at `/api/mcp`. Start Postgres first using the [workspace setup](../../README.md#local-anvil). Run `pnpm dev:testnet` to attach to an existing Testnet deployment on port 3001.

The local runner starts with a fresh deployment and one baseline model feed. Connect a disposable browser account using the printed Anvil RPC. Open **Dev tools** to fund an address with HBAR and USDC, advance the clock by an interval or to the next sale, cover, or settlement boundary, or report a model price. Create your policy wallet or vault through the shared MCP, then sign the approval in your browser wallet. Restarting the runner discards the local chain state.

For standalone startup, use [.env.example](.env.example) as a reference, build the SDK and MCP, and run `pnpm --filter @vane/web dev`. Set `VANE_ENV` and a matching deployment manifest. Local mode requires a loopback RPC and uses chain 31337. Testnet mode uses chain 296 and enables Mirror Node history and HCS trails. `VANE_VIEW_OWNER` optionally prefills the portfolio.

## Owner approvals

1. Set `VANE_SIGN_SECRET` on the web server. Shared MCP uses the configured public origin for approval links. A standalone MCP process uses `VANE_WEB_URL` and the same approval secret.
2. Set `DATABASE_URL` for the approval store. Call an owner proposal tool in MCP and open the returned `/sign/<approval-id>` link. The web server verifies the HMAC, configured chain ID, deadline, and call descriptions.
3. Connect the required owner wallet and sign each call in order. Before signing, the app compares a relay block hash against the browser wallet’s network, to identify the exact chain instance before submitting. Each confirmed receipt is shown before the next call is enabled.

Keep wallet and agent credentials in their respective wallet or server. The shared MCP uses Better Auth for wallet sign-in and OAuth. See the [shared deployment settings](../../packages/mcp/README.md#deploy-shared-mcp).
