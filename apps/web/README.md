# Vane Web

The web app shows the compute cover market, buyer and underwriter portfolios, recent purchases and settlements, and public agent decision trails. Owner transactions start from an MCP approval link.

## Start the app

Run `pnpm dev:local` from the repository root for the seeded Anvil app on port 3000. Run `pnpm dev:testnet` to attach to an existing Testnet deployment on port 3001. Both commands start the matching MCP services and verify the deployment before serving app data. See the [workspace setup](../../README.md#development-environments).

For standalone startup, use [.env.example](.env.example) as a reference, build the SDK and MCP, and run `pnpm --filter @vane/web dev`. Set `VANE_ENV` and a matching deployment manifest. Local mode requires a loopback RPC and uses chain 31337. Testnet mode uses chain 296 and enables Mirror Node history and HCS trails. `VANE_VIEW_OWNER` optionally prefills the portfolio.

## Owner approvals

1. Use the same `VANE_SIGN_SECRET` on the web and MCP servers. Set `VANE_WEB_URL` on MCP to the web server origin.
2. Call an owner proposal tool in MCP and open the returned `/sign` link. The web server verifies the HMAC, configured chain ID, deadline, and call descriptions.
3. Connect the required owner wallet and sign each call in order. Before signing, the app compares a relay block hash against the browser wallet’s network, to identify the exact chain instance before submitting. Each confirmed receipt is shown before the next call is enabled.

Keep wallet and agent credentials in their respective wallet or server. The web server only needs the deployment addresses and the approval HMAC secret.
