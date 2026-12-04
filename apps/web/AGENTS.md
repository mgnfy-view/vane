# Vane Web

- Apply the [TypeScript style skill](../../.agents/skills/typescript-style/SKILL.md) to the Next.js App Router workspace.
- Keep App Router routes thin and keep server-only configuration, Better Auth, database access, and approval verification on the server. Use Wagmi for browser wallet connections and `@vane/sdk` for protocol state, calldata descriptions, simulated transactions, and receipts.
- Use the connected owner wallet to sign calls from a short approval link. Revalidate the approval before signing and preserve the relay block-hash check. The checkpoint distinguishes independent Anvil instances on the same chain ID. Keep HMAC credentials and signing keys out of browser data and logs.
- Restrict dev tools to the loopback Anvil deployment. Use them to fund ETH and USDC, advance the epoch clock, and report test feed prices.
- Use the existing light Swiss-style design in `app/globals.css`. Keep copy flush left and controls clearly labelled, with functional colours and visible focus states.
- Run `pnpm --filter @vane/web build` and `pnpm --filter @vane/web test` after changing the UI or approval routes.
