# Vane MCP

One shared Streamable HTTP endpoint serves buyers and underwriters. Every request resolves its owner and role from a wallet-authenticated OAuth grant.

## Connect an agent

1. Start `pnpm dev:local` or `pnpm dev:testnet` using the [workspace setup](../../README.md#development-environments). Add the printed `/api/mcp` URL to a client that supports Streamable HTTP, OAuth, and dynamic client registration.
2. Open the client’s authorization URL, connect an installed wallet such as Rabby or MetaMask, and sign in. Choose buyer or underwriter and select **Authorize agent**. Call `get_connection` to inspect the owner, role, and delegate.
3. For a new buyer call `setup_wallet`, then `fund_wallet`. For a new underwriter call `create_vault`, then `deposit_capital` and `set_risk_limits`. Sign each approval in the owner wallet. For an existing wallet or vault, use `assign_agent` or `assign_pricer` to authorize the new delegate. Fund the delegate address with gas before agent writes. The create tools can include that funding in the approval.
4. Give each agent write a UUID in `requestId`. Reuse that ID and the same inputs on retry. A recovered request returns its recorded transaction and receipt status. A pending submission blocks the next write for that delegate until the receipt is reconciled. In shared mode `post_prices` submits one offer per call.

For `pnpm dev:local`, connect a disposable browser account to the printed Anvil RPC and fund the owner under **Dev tools → Airdrop** in the web app before setup. The local market starts empty. The smoke commands create their own owners and offers.

### Codex

Use one Codex entry per role. Both entries point at the same MCP URL, and Codex uses each entry's name in tool calls. Add the following to your Codex `config.toml`. For Testnet, replace the URL in both entries with the Testnet MCP URL.

```toml
[mcp_servers.vane-buyer]
url = "http://127.0.0.1:3000/api/mcp"
scopes = ["vane", "vane:buyer", "offline_access"]

[mcp_servers.vane-underwriter]
url = "http://127.0.0.1:3000/api/mcp"
scopes = ["vane", "vane:underwriter", "offline_access"]
```

With Vane running, sign in to each entry you want to use. You can use the same owner wallet for both roles. Codex saves the OAuth grant per entry, so sign in again after changing an entry's name.

```sh
codex mcp login vane-buyer
codex mcp login vane-underwriter
```

## Optional Testnet agent identity

After authorizing and funding the delegate, ask the agent to call `setup_agent_identity`. The delegate pays for the HCS decision topic. Open the approval link and sign the ERC-8004 mint from the owner wallet. Call setup again to confirm the mint, publish the first HCS profile, and set the delegate’s account memo. If needed, pass the owner approval’s `transactionHash` from the wallet or explorer. `get_connection` shows the registered ID and topic.

When the owner has already authorized a replacement delegate that the private signer controls, run the same setup tool. It publishes a replacement topic linked to the previous topic and returns an owner approval to update the existing identity. The NFT ID stays the same. Identity setup is optional and available only on Hedera Testnet. Local Anvil has no identity tool.

## Deploy shared MCP

Build with `pnpm --filter @vane/web... run build`. On Railway, run Next.js as the public web and MCP service. Run the signer on the private network. Better Auth creates its Postgres tables on first use. Configure clients with `https://<public-origin>/api/mcp` and sign in again when replacing the retired Express endpoint.

| Service | Start command | Environment |
| --- | --- | --- |
| Public web and MCP | `pnpm --filter @vane/web start` | `DATABASE_URL`, `VANE_ENV`, `VANE_DEPLOYMENT_FILE`, `VANE_PUBLIC_ORIGIN`, `BETTER_AUTH_SECRET`, `VANE_SIGNER_URL`, `VANE_SIGNER_TOKEN`, `VANE_SIGN_SECRET`, and platform `PORT`. |
| Private signer | `pnpm --filter @vane/mcp start:signer` | `VANE_SIGNER_DATABASE_URL`, `VANE_SIGNER_MASTER_KEY`, `VANE_SIGNER_TOKEN`, `VANE_SIGNER_CHAIN_ID=296`, `VANE_SIGNER_HOST=::`, and platform `PORT`. |

Generate a stable `BETTER_AUTH_SECRET` with `openssl rand -hex 32`. Use an HTTPS public origin for hosted MCP. The development runner uses a loopback origin and creates a private, gitignored `.env.vane-auth` file when the profile omits the secret. Keep the secret stable for each database so Better Auth can decrypt its signing keys after a restart.

Use absolute manifest paths inside the deployed runtime. Share `VANE_SIGNER_TOKEN` only between MCP and signer. Use separate DB credentials and databases for those services in hosted environments. The signer stores delegate keys encrypted in its database. Generate its 32-byte master key with `openssl rand -hex 32` and keep it stable with the signer backups. If the master key is lost, the affected owners can revoke the delegates onchain and authorize replacements from a fresh signer database. Only the owner can authorize, revoke, or rotate a delegate onchain.

## Standalone fixture and stdio

`pnpm smoke:local` uses isolated buyer and underwriter instances on the Hedera Testnet fork. A standalone stdio client can run `node --env-file=packages/mcp/.env packages/mcp/dist/src/index.js` from the repo root with [the standalone example](.env.example). Use this fixed-role process for a single owner under their own control.

## Tools and roles

| Role | Workflow |
| --- | --- |
| Read-only | Inspect epochs, model prices and history, offers, exact-size quotes, wallet limits, vault exposure, recent positions, and agent decision trails. |
| Buyer | Compare quotes, evaluate the agent's own price scenarios, and call `buy_cover` with exact offer terms, per-order premium ceilings, and a rationale. An order exceeding the remaining agent allowance can produce an owner approval. |
| Underwriter | Evaluate the pricer's own price scenarios, publish or replace offers, pause individual offers or all sales, and settle cover from the configured vault. Each posted offer is a separate transaction. |
| Owner via approval link | Create and fund a policy wallet or underwriting vault, authorize the configured delegate, update limits, withdraw funds, and resume vault sales. The owner reviews and signs each request in their wallet. |

Tool results include `environment` and `chainId`. On-chain amounts and Unix timestamps use decimal strings. Prices are USDC base units per million output tokens. HBAR transaction values use relay weibars. The model chooses what to buy or post. The server submits only named actions with a delegated key, and the contracts enforce guardrails during simulation and execution.

When a shared write lacks native gas, Vane returns a funding approval for the delegate's estimated shortfall. A buyer purchase short of USDC can return an approval to deposit the difference into the policy wallet. Sign the funding approval and retry the original write with the same `requestId`. An underwriter's `quote_order` can suggest a USDC deposit for its own vault if available collateral is the constraint and the order fits within its exposure limit.

Owner proposals return short `/sign/<approval-id>` links. The web app stores the signed request in Postgres and checks the signature, owner, chain, deadline, and call descriptions before signing. For standalone MCP, set `VANE_WEB_URL` and use the same `VANE_SIGN_SECRET` as the web app. Old approval URLs with inline payloads must be regenerated. Create the contract before requesting USDC funding or configuring an existing vault's risk limits.

## Decision audit trail

With the standalone Testnet process, enable HCS with `VANE_HCS_ACCOUNT_ID` and `VANE_AGENT_UAID`. Use the native account controlled by the same key as `VANE_AGENT_KEY`. Call `setup_decision_topic` during onboarding and retry it if the profile is still indexing. Setup reuses the agent's account memo and one canonical topic.

Purchases, repricing, pauses, settlement and buy approvals include an HCS audit status in the tool response. Use `log_decision` for a skip, rejection, or review. Messages are public, so include only reasoning suitable for publication. If an action is confirmed while its audit is pending, check the topic before logging again. If relay confirmation is pending, check the returned transaction hash before retrying the action.

## Verify

```sh
pnpm --filter @vane/sdk build
pnpm --filter @vane/mcp typecheck
pnpm --filter @vane/mcp test
```

Run `pnpm smoke:shared:local` from the root for wallet authorization, owner isolation, delegate revocation, and transaction retries against Postgres and Anvil.
