# Vane Web

The web app shows the compute cover market, buyer and underwriter portfolios, recent purchases and settlements, and public agent decision trails. Owner transactions start from an MCP approval link.

## Run locally

Build the shared packages, copy [.env.example](.env.example) to `.env.local` in this workspace, and set `VANE_DEPLOYMENT_FILE` to the deployment JSON with `market`, `factory`, `lens`, and `usdc` addresses.

```sh
pnpm --filter @vane/sdk build
pnpm --filter @vane/mcp build
pnpm --filter @vane/web dev
```

Open http://localhost:3000. Set `VANE_VIEW_OWNER` to prefill the portfolio. For a private Anvil fixture using chain ID 296, set `VANE_LOCAL_CHAIN=true` and point `VANE_RPC_URL` at its loopback relay. Local activity uses RPC logs. Testnet activity and HCS decisions use the Hedera Mirror Node.

## Owner approvals

1. Use the same `VANE_SIGN_SECRET` on the web and MCP servers. Set `VANE_WEB_URL` on MCP to the web server origin.
2. Call an owner proposal tool in MCP and open the returned `/sign` link. The web server verifies the HMAC, Testnet chain ID, deadline, and call descriptions.
3. Connect the required owner wallet and sign each call in order. Before signing, the app compares a relay block hash against the browser wallet’s network, since a local Anvil chain can share Testnet’s chain ID. Each confirmed receipt is shown before the next call is enabled.

Keep wallet and agent credentials in their respective wallet or server. The web server only needs the deployment addresses and the approval HMAC secret.
