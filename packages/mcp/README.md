# Vane MCP

One shared Streamable HTTP endpoint serves buyers and underwriters. Every request resolves its owner and role from a wallet-authenticated OAuth grant.

## Connect an agent

1. Start `pnpm dev:local` or `pnpm dev:testnet` using the [workspace setup](../../README.md#development-environments). Add the printed `/api/mcp` URL to a client that supports Streamable HTTP, OAuth, and dynamic client registration.
2. Open the client’s authorization URL, connect an installed wallet such as Rabby or MetaMask, and sign in. Choose buyer or underwriter and select **Authorize agent**. Call `get_status` to inspect the role, delegate readiness, epoch windows, and limits.
3. For a new buyer call `setup_wallet`, then `fund_wallet`. For a new underwriter call `create_vault`, then `deposit_capital` and `set_risk_limits`. Sign each approval in the owner wallet. For an existing wallet or vault, use `assign_agent` or `assign_pricer` to authorize the new delegate. Fund the delegate address with gas before agent writes. The create tools can include that funding in the approval.
4. Reuse the opaque `quoteId` and rationale when retrying a purchase. For seller and settlement writes, reuse the UUID `requestId` and original inputs. A pending submission blocks the next write by that delegate until it is reconciled. `post_prices` submits one offer per shared call.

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

## Shared playbooks

Run the MCP prompt for the selected role, or load the matching Markdown exported by `@vane/skills`. Interactive agents and external schedules start runs.

- The [buyer playbook](../skills/vane-buyer/SKILL.md) uses `get_offers`, `analyze_cover` and `quote_cover` to choose an exact purchase. Pass the opaque quote ID to `buy_cover`, or use `propose_cover` when only the delegate allowance fails. New buyer execution ends 120 seconds before cover starts on the chain clock. Existing receipts can still be reconciled.
- The [seller playbook](../skills/vane-seller/SKILL.md) uses the underwriter connection. It calculates `price_offers`, posts one offer per `post_prices` call, and follows `refresh_quotes` pages from an external schedule. From cover end onward, `get_settlement` reports how many positions remain for bounded settlement. Owners can sign a `withdraw_unlocked` approval in any phase, up to the vault's available capital.

Tool results include `environment` and `chainId`. Onchain amounts and Unix timestamps use decimal strings. Prices use USDC base units per million output tokens. HBAR transaction values use relay weibars. The model chooses what to buy or post, and the contracts enforce guardrails during execution.

A shared write that lacks native gas can return an owner funding approval for the estimated shortfall. Fund the signer and retry using the original quote or request ID. For wallet USDC, use `fund_wallet` before retrying. The standalone fixture supports exact-order calls and its existing funding proposals.

Owner proposals return short `/sign/<approval-id>` links. The web app stores the signed request in Postgres and checks the signature, owner, chain, deadline, and call descriptions before signing. For standalone MCP, set `VANE_WEB_URL` and use the same `VANE_SIGN_SECRET` as the web app. Old approval URLs with inline payloads must be regenerated. Create the contract before requesting USDC funding or configuring an existing vault's risk limits.

## Decision audit trail

Shared Testnet connections use the delegate’s verified HCS topic after identity setup. Use `log_decision` for skips, reviews, and owner-supplied profiles, guidance, or seller desk settings. `get_memory` returns those records separately from chain-confirmed positions. On Anvil, supply settings in the prompt and read positions from chain.

With the standalone Testnet process, enable HCS with `VANE_HCS_ACCOUNT_ID` and `VANE_AGENT_UAID`. Use the native account controlled by the same key as `VANE_AGENT_KEY`. Call `setup_decision_topic` during onboarding and retry it if the profile is still indexing. Setup reuses the agent's account memo and one canonical topic.

Purchases, repricing, pauses, settlement and buy approvals include an HCS audit status in the tool response. Messages are public, so include only reasoning suitable for publication. If an action is confirmed while its audit is pending, check the topic before logging again. If relay confirmation is pending, check the returned transaction hash before retrying the action.

## Verify

```sh
pnpm --filter @vane/mcp... build
pnpm --filter @vane/mcp typecheck
pnpm --filter @vane/mcp test
```

Run `pnpm smoke:shared:local` from the root for both playbooks on three model feeds, including owner authorization, stale and duplicate quotes, expiry at the exact cutoff, refresh, and settlement against Postgres and Anvil.
