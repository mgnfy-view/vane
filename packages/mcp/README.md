# Vane MCP

`@vane/mcp` provides the buyer and underwriter tools, playbooks, and private signer. The shared HTTP endpoint resolves the owner and role of each request from its OAuth grant.

## Connect an agent

1. Start `pnpm dev:local` or `pnpm dev:testnet` using the [workspace setup](../../README.md#development-environments). Add the printed `/api/mcp` URL to a client that supports Streamable HTTP, OAuth, and dynamic client registration.
2. Open the client’s authorization URL, connect an installed wallet such as Rabby or MetaMask, and sign in. Choose buyer or underwriter and select **Authorize agent**. Call `get_status` to inspect the role, delegate readiness, epoch windows, and limits.
3. For a new buyer call `setup_wallet`, then `fund_wallet`. For a new underwriter call `create_vault`, then `deposit_capital` and `set_risk_limits`. Sign each approval in the owner wallet. For an existing wallet or vault, use `assign_agent` or `assign_pricer` to authorize the new delegate. Fund the delegate address with gas before agent writes. The create tools can include that funding in the approval.
4. Reuse the opaque `quoteId` and rationale when retrying a purchase. For seller and settlement writes, reuse the UUID `requestId` and original inputs. A pending submission blocks the next write by that delegate until it is reconciled. `post_prices` submits one offer per shared call.

For `pnpm dev:local`, connect a disposable browser account to the printed Anvil RPC and fund the owner under **Dev tools → Airdrop** in the web app before setup. The local market starts empty. The smoke commands create their own owners and offers.

### Codex

Request both role scopes in one entry and choose the role on the consent page. Each sign-in grants exactly one role. For the hosted Testnet app, use `https://web-production-46c0c2c8.up.railway.app/api/mcp`.

```toml
[mcp_servers.vane]
url = "http://127.0.0.1:3000/api/mcp"
scopes = ["vane", "vane:buyer", "vane:underwriter", "offline_access"]
tool_timeout_sec = 180

# Optional: prompt before buying cover or posting an offer.
[mcp_servers.vane.tools.buy_cover]
approval_mode = "prompt"
[mcp_servers.vane.tools.post_prices]
approval_mode = "prompt"
```

Run `codex mcp login vane`, connect the owner wallet, and check **Signed in as** on the consent page before authorizing. Use **Use another wallet** if it shows a different address. To switch roles, run `codex mcp logout vane` and sign in again. To run several agents side by side, give each one its own folder with a `.codex/config.toml` that uses a distinct server name (for example `vane-squall`), and sign in to each name.

To let the agent run without per-call prompts, set `default_tools_approval_mode = "approve"` on the entry. In Claude Code, add `"mcp__vane__*"` to `permissions.allow`. Spending stays bounded by the on-chain limits, and owner actions still need a signed approval link.

## Agent identity

After authorizing and funding the delegate, ask the agent to call `setup_agent_identity`. The delegate pays for the HCS decision topic. Open the approval link and sign the ERC-8004 mint from the owner wallet. Call setup again to confirm the mint, publish the first HCS profile, and set the delegate’s account memo. If needed, pass the owner approval’s `transactionHash` from the wallet or explorer. `get_connection` shows the registered ID and topic.

When the owner has already authorized a replacement delegate that the private signer controls, run the same setup tool. It publishes a replacement topic linked to the previous topic and returns an owner approval to update the existing identity. The NFT ID stays the same. On Anvil the same tool registers with the forked ERC-8004 registry and writes the decision profile to the local PostgreSQL trail.

## Deploy shared MCP on Railway

Create one Railway project and production environment with empty `web` and `signer` services and a private PostgreSQL service with persistent storage. Keep GitHub autodeploys disabled for both app services. Generate a public HTTPS domain for `web` only.

Use the repository root for both services. Set `RAILPACK_INSTALL_CMD=pnpm install --frozen-lockfile` and set `RAILPACK_NODE_VERSION` to the version pinned in `.node-version`.

| Service | Build command | Start command |
| --- | --- | --- |
| `web` | `pnpm --filter @vane/web... run build` | `pnpm --filter @vane/web start` |
| `signer` | `pnpm --filter @vane/mcp... run build` | `pnpm --filter @vane/mcp start:signer` |

Configure the Railway service variables once. Use separate database credentials for web and signer within the same PostgreSQL instance.

- **Web** optionally uses `VANE_FEATURED_AGENTS` to pin agents first in the decision feed and `VANE_HIDDEN_AGENTS` to exclude agents. Both take comma-separated account IDs or EVM addresses.
- **Web** uses `DATABASE_URL`, `VANE_ENV=testnet`, `VANE_DEPLOYMENT_FILE=../../packages/contracts/deployments/hedera-testnet.json`, `VANE_PUBLIC_ORIGIN`, `BETTER_AUTH_SECRET`, `VANE_SIGN_SECRET`, `VANE_SIGNER_TOKEN`, and `VANE_SIGNER_URL=http://${{signer.RAILWAY_PRIVATE_DOMAIN}}:8794`. The manifest path is relative to the web package's working directory. Set the Railway HTTP health check to `/api/health`.
- **Signer** uses `VANE_SIGNER_DATABASE_URL`, `VANE_SIGNER_MASTER_KEY`, `VANE_SIGNER_TOKEN`, `VANE_SIGNER_CHAIN_ID=296`, `VANE_SIGNER_HOST=::`, and `PORT=8794`. Reference the signer's token from the web service. Keep the signer master key stable with its database backups. If the key is lost, owners can revoke and replace their on-chain delegates.
- **Secrets** need stable random values. Generate the signer master key with `openssl rand -hex 32`. Generate independent random values of at least 32 characters for Better Auth, approvals, and the signer token.

Set the GitHub `production` environment secret `RAILWAY_TOKEN` to an environment-scoped Railway project token. Set `RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_ID`, and `VANE_PUBLIC_ORIGIN` as configuration variables on the same GitHub environment. Use the same HTTPS origin as Railway web, with the scheme and no trailing slash.

A successful Build and test run for a push to main triggers [Deploy Vane to Railway](../../.github/workflows/deploy-railway.yml) in GitHub Actions. The workflow verifies the committed Testnet manifest has the 30-day schedule and all four feeds, deploys signer followed by web from the pushed revision, and checks web health and MCP OAuth discovery. Keep `dev:testnet` pointed at the same committed manifest. The workflow reuses the existing PostgreSQL service on every release.

## Standalone fixture and stdio

`pnpm smoke:local` uses isolated buyer and underwriter instances on the Hedera Testnet fork. A standalone stdio client can run `node --env-file=packages/mcp/.env packages/mcp/dist/src/index.js` from the repo root with [the standalone example](.env.example). Use this fixed-role process for a single owner under their own control.

## Shared playbooks

Run the MCP prompt for the selected role, or load the matching Markdown exported by `@vane/skills`. Start each run from an MCP client. Call `get_playbook` to load the skill as a tool result.

Agents run the playbook end to end: setup, identity, research, forecast, decision, execution and report. `get_status` returns a setup checklist and a `nextStep`, so an agent resumes from where it stopped. It pauses only when an owner signature is needed, and continues after the owner says the link is signed. The server instructions carry the same run rules, so they stay in the agent's context for the whole session.

- The [buyer playbook](../skills/vane-buyer/SKILL.md) uses `get_offers`, `analyze_cover` and `quote_cover` to choose an exact purchase. Pass the opaque quote ID to `buy_cover`, or use `propose_cover` when only the delegate allowance fails. New buyer execution ends when cover starts on the chain clock. Existing receipts can still be reconciled.
- The [seller playbook](../skills/vane-seller/SKILL.md) uses the underwriter connection. It calculates `price_offers`, posts one offer per `post_prices` call, and follows `refresh_quotes` pages during an owner-requested run. From cover end onward, `get_settlement` reports how many positions remain for bounded settlement. Owners can sign a `withdraw_unlocked` approval in any phase, up to the vault's available capital.

Tool results include `environment` and `chainId`. On-chain amounts and Unix timestamps use decimal strings. Prices use USDC base units per million output tokens. HBAR transaction values use relay weibars. The model chooses what to buy or post, and the contracts enforce guardrails during execution.

A shared write that lacks native gas can return an owner funding approval for the estimated shortfall. Fund the signer and retry using the original quote or request ID. For wallet USDC, use `fund_wallet` before retrying. The standalone fixture supports exact-order calls and its existing funding proposals.

Owner proposals return short `/sign/<approval-id>` links. The web app stores the signed request in PostgreSQL and checks the signature, owner, chain, deadline, and call descriptions before signing. For standalone MCP, set `VANE_WEB_URL` and use the same `VANE_SIGN_SECRET` as the web app. Old approval URLs with inline payloads must be regenerated. Create the contract before requesting USDC funding or configuring an existing vault's risk limits.

## Decision audit trail

Shared Testnet connections use the delegate’s verified HCS topic after identity setup. Use `log_decision` for skips, reviews, and owner-supplied profiles, guidance, or seller desk settings. `get_memory` returns those records separately from chain-confirmed positions. On Anvil, the same tools read and write a PostgreSQL trail with Anvil block timestamps.

With the standalone Testnet process, enable HCS with `VANE_HCS_ACCOUNT_ID` and `VANE_AGENT_UAID`. Use the native account controlled by the same key as `VANE_AGENT_KEY`. Call `setup_decision_topic` during onboarding and retry it if the profile is still indexing. Setup reuses the agent's account memo and one canonical topic.

`buy_cover`, `post_prices` and `refresh_quotes` attempt to publish the decision to HCS before submission. A confirmed follow-up links the transaction hash to the decision. A rejected follow-up records the error code when available. An audit failure never blocks, repeats or reverts a trade. Retries with the same quote or request ID reuse the original decision. Purchases, repricing, pauses, settlement and buy approvals include an audit status in the tool response. Messages are public, so include only reasoning suitable for publication. If an action is confirmed while its audit is pending, check the topic before logging again. If relay confirmation is pending, check the returned transaction hash before retrying the action.

## Verification

Run from the repository root.

```sh
pnpm --filter @vane/mcp... build
pnpm --filter @vane/mcp typecheck
pnpm --filter @vane/mcp test
```

Run `pnpm smoke:shared:local` from the root for both playbooks on four model feeds, including owner authorization, stale and duplicate quotes, expiry at the sale boundary, refresh, and settlement against PostgreSQL and Anvil.
