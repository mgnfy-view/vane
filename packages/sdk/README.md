# Vane SDK

`@vane/sdk` is a pnpm workspace package for Hedera testnet reads, call building, signing, and Mirror Node events. It uses viem. Run `pnpm --filter @vane/sdk build` to emit the ESM package.

Monetary quantities and contract counters use `bigint`. USDC and per-million-output-token prices use six decimals. `units.parseHbar` returns relay weibars.

After changing contracts, build them and run `pnpm --filter @vane/sdk abis:generate`. Run `pnpm --filter @vane/sdk abis:check` against fresh Foundry artifacts to detect drift. The checked-in Testnet config has placeholder addresses. Pass confirmed `market`, `factory`, `lens`, and `usdc` addresses in `deployment` when using your own deployment.

## Read a sale and its offers

```ts
import { createVane } from '@vane/sdk'

const sdk = createVane({ network: 'testnet', deployment })
const epoch = await sdk.read.epoch()
if (epoch.phase === 1) {
  const { groups, failedVaults } = await sdk.read.board({ epoch: epoch.epoch })
  console.log(groups, failedVaults)
}
```

Set `pinReads: false` for a relay that cannot read a pinned block. In that mode reads use latest state and skip the per-block SDK cache.

## Build, inspect, and encode a purchase

```ts
import { encodeSignRequest } from '@vane/sdk'

const call = sdk.build.buyCover({ wallet, orders: [order] })
const request = {
  version: 1 as const,
  chainId: call.chainId,
  signer: agent,
  deadline: BigInt(Math.floor(Date.now() / 1000) + 300),
  label: 'Buy compute cover',
  calls: [call],
}
const description = await sdk.describe(call, request)
if (description.summary) console.log(encodeSignRequest(request))
```

An approval server must authenticate the encoded payload and check its deadline and signer. For SDK writes, configure a viem wallet client or local account. Call `write.send({ call })` or the matching write action to simulate, submit, and return a confirmed receipt.

`build.setupWallet` and `build.setupVault` return ordered steps. Execute creation first, then pass its receipt to each dependent step's `resolve` method. Encode only resolved calls in a sign request. To describe HBAR sent to an agent or pricer EOA, supply the request that also names that delegate in a decoded create or update call.

## Verification

Run `pnpm --filter @vane/sdk test` from the repo root. The focused suite covers the agent purchase, approval boundaries, receipt-based setup, and Mirror Node events. Tests and shared fixtures live in `test/`.

For a live Testnet smoke, build the SDK and set `VANE_DEPLOYMENT_FILE`, `VANE_AGENT_KEY`, `VANE_WALLET_OWNER`, and `VANE_VAULT_OWNER`. Use a funded policy wallet, a funded authorized agent, and a live offer, then run `pnpm --filter @vane/sdk smoke`. The script submits one purchase and waits for its Mirror Node events.
