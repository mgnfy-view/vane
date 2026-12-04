# Vane MCP

Connect any MCP client to a Vane environment (Anvil chain 31337 or Hedera Testnet chain 296). A process is scoped to one role and owner. Use separate configurations, agent keys, and bearer tokens for a buyer and a pricer.

## Start MCP

Use `pnpm dev:local` or `pnpm dev:testnet` from the repository root to start matching MCP and web services. The runner prints a private file with the role URLs and bearer tokens. See the [workspace setup](../../README.md#development-environments).

For a standalone MCP process, build the SDK and server from the repo root.

```sh
pnpm --filter @vane/mcp... run build
```

Copy [.env.example](.env.example) to `packages/mcp/.env`. Set `VANE_ENV` and point `VANE_DEPLOYMENT_FILE` at a manifest tagged with the same environment and chain ID. Run `node --env-file=packages/mcp/.env packages/mcp/dist/src/index.js` from the repository root, or use the following MCP client configuration with absolute paths.

```json
{
  "mcpServers": {
    "vane": {
      "command": "node",
      "args": [
        "--env-file=/path/to/vane-protocol/packages/mcp/.env",
        "/path/to/vane-protocol/packages/mcp/dist/src/index.js"
      ]
    }
  }
}
```

For Streamable HTTP, set `VANE_TRANSPORT=http` and `VANE_HTTP_TOKEN` to a random base64url token of at least 32 characters. Configure the client to send `Authorization: Bearer <token>` to `http://127.0.0.1:8787/mcp`. Terminate TLS at a proxy before exposing the endpoint outside the host.

## Tools and roles

| Role | Workflow |
| --- | --- |
| Read-only | Inspect epochs, model prices and history, offers, exact-size quotes, wallet limits, vault exposure, recent positions, and agent decision trails. |
| Buyer | Compare quotes, evaluate the agent's own price scenarios, and call `buy_cover` with exact offer terms, per-order premium ceilings, and a rationale. An order exceeding the remaining agent allowance can produce an owner approval. |
| Underwriter | Evaluate the pricer's own price scenarios, publish or replace an offer table, pause individual offers or all sales, and settle cover from the configured vault. Each posted offer is a separate transaction. A partial response reports the completed transactions and the first failure. |
| Owner via approval link | Create and fund a policy wallet or underwriting vault, authorize the configured delegate, update limits, withdraw funds, and resume vault sales. The owner reviews and signs each request in their wallet. |

Tool results include `environment` and `chainId`. On-chain amounts and Unix timestamps use decimal strings. Prices are USDC base units per million output tokens. HBAR transaction values use relay weibars. The model chooses what to buy or post. The server submits only named actions with a delegated key, and the contracts enforce guardrails during simulation and execution.

Set `VANE_WEB_URL` and `VANE_SIGN_SECRET` to enable owner proposals. The server returns `/sign?payload=…&signature=…` links. The web server imports `verifyApprovalPayload` from `@vane/mcp/approval` to verify the HMAC, expected signer, chain, and deadline before passing calls to the sign page. The sign page uses SDK descriptions to verify what the user is about to sign. Create the contract before requesting USDC funding or configuring an existing vault's risk limits.

## Decision audit trail

On Testnet, enable HCS with `VANE_HCS_ACCOUNT_ID` and `VANE_AGENT_UAID`. Use the native account controlled by the same key as `VANE_AGENT_KEY`. Call `setup_decision_topic` during onboarding and retry it if the profile is still indexing. Setup reuses the agent's account memo and one canonical topic.

Purchases, repricing, pauses, settlement and buy approvals include an HCS audit status in the tool response. Use `log_decision` for a skip, rejection, or review. Messages are public, so include only reasoning suitable for publication. If an action is confirmed while its audit is pending, check the topic before logging again. If relay confirmation is pending, check the returned transaction hash before retrying the action.

## Verify

```sh
pnpm --filter @vane/sdk build
pnpm --filter @vane/mcp typecheck
pnpm --filter @vane/mcp test
```

The tests use an MCP client and exercise role isolation, authenticated HTTP, decimal-string amounts, and owner approval verification. A live demo requires actual Testnet deployment addresses, a funded delegate, and a configured wallet or vault.
