# Vane SDK

`@vane/sdk` provides viem reads, transaction builders, writes, and event watchers for Anvil and Hedera Testnet. Use the main entry point in browser or Node applications. The `@vane/sdk/hcs` entry point requires Node.

## Setup

From the repository root, run `pnpm --filter @vane/sdk build` to build the ESM package.

Monetary quantities and contract counters use `bigint`. USDC and per-million-output-token prices use six decimals. `units.parseHbar` returns relay weibars. HCS encodes bigints as decimal strings.

Pass the deployment manifest explicitly when creating a client. Use the [shared Testnet manifest](../contracts/deployments/hedera-testnet.json) for the deployed market. Select `network: 'local'` with a loopback `rpcUrl` and the generated local deployment. Local history and watchers use RPC logs and block cursors. Testnet uses the Mirror Node and consensus timestamps. Mirror Node clients, HashScan links, and HCS are available on Testnet.

Service startup uses `parseDeploymentManifest` and `verifyDeployment(sdk.client)` to check the environment tag, chain ID, and contract wiring before serving requests.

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

An approval server must authenticate the encoded payload and check its deadline, signer, and the selected chain ID. For SDK writes, configure a viem wallet client or local account. Call `write.send({ call })` or the matching write action to simulate, submit, and return a confirmed receipt.

Await `build.setupWallet` and `build.setupVault` for ordered steps. Await `build.transferHbar` with the sender address so Testnet can estimate the cost of creating a new recipient account. Execute creation first, then pass its receipt to each dependent step's `resolve` method. Encode only resolved calls in a sign request. To describe HBAR sent to an agent or pricer EOA, supply the request that also names that delegate in a decoded create or update call.

## Set up an audit topic and record a decision from Node

```ts
import { makeMirror, networks, readDecisionProfile } from '@vane/sdk'
import { createHcs } from '@vane/sdk/hcs'

const mirror = makeMirror(networks.testnet.mirrorUrl)
const hcs = createHcs({ network: 'testnet', accountId, agentKey })
try {
  const { topicId } = await hcs.setupDecisionTopic({
    profile: { v: 1, kind: 'profile', uaid, role: 'buyer' },
  })
  const profile = await readDecisionProfile(mirror, { topicId })
  if (profile.status === 'ready') {
    await hcs.logDecision({
      topicId,
      message: {
        v: 1, uaid, role: 'buyer', epoch: 0n, kind: 'skip',
        summary: 'No live offers',
      },
    })
  }
} finally {
  hcs.close()
}
```

Setup looks up the agent's account memo first. Without a memo, it scans the agent's successful topic creations on the Mirror Node, newest first, and reuses the first topic whose submit key matches. If none is indexed, it creates a topic. It then writes `vane:decisions=<topicId>` before posting the profile at sequence 1. Setup calls for the same agent share one operation within a process.

An interrupted setup resumes from the memo or indexed topic history. Immediately after topic creation, a Mirror Node indexing delay can make it temporarily undiscoverable. Concurrent setup across server processes is outside this flow's scope.

To list recently created market accounts, call `readMarketAgents(client, { limit })`. It reads vault and wallet creation events (Mirror Node on Testnet, RPC logs as the fallback) and returns each owner, account and role, newest first. Read the current delegate from the Lens, since owners can reassign it.

Readers can call `readVerifiedDecisionTopic` to discover and verify a topic with one account lookup, then use `readDecisionProfile` and `readDecisionTrail` from the browser-safe SDK. Show **Setting up** when `readDecisionProfile` returns `status: 'settingUp'`. The trail validates the profile and decisions with Zod and enforces the UTF-8 size limit.

## Verification

After changing contracts, build them and run `pnpm --filter @vane/sdk abis:generate`. Run `pnpm --filter @vane/sdk abis:check` against fresh Foundry artifacts to detect drift.

Run `pnpm --filter @vane/sdk test` from the repo root. The focused suite covers the agent purchase, approval boundaries, receipt-based setup, Mirror Node events, and HCS recovery and validation. Tests and shared fixtures live in `test/`.

For a deliberately signed live Testnet smoke, build the SDK and set `VANE_ENV=testnet`, `VANE_DEPLOYMENT_FILE`, `VANE_AGENT_KEY`, `VANE_WALLET_OWNER`, and `VANE_VAULT_OWNER`. Use a funded policy wallet, a funded authorized agent, and a live offer, then run `pnpm --filter @vane/sdk smoke`. The script submits one purchase and waits for its Mirror Node events.
