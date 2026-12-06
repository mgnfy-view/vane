# Vane Contracts

`@vane/contracts` contains the Solidity contracts for model price feeds, policy wallets, underwriter vaults, and settlement. Premiums and payouts use native Hedera USDC.

| Contract | Responsibility |
| --- | --- |
| [`VaneFeed`](src/VaneFeed.sol) | Records reported prices and computes the time-weighted average for one model. |
| [`VaneMarket`](src/VaneMarket.sol) | Manages feeds and vaults, sets epoch timing, and handles purchases and settlement. |
| [`VaneVault`](src/VaneVault.sol) | Holds collateral and enforces risk limits on offers from an authorized pricer. |
| [`VaneWallet`](src/VaneWallet.sol) | Funds purchases with an epoch premium budget, per-model caps, and a separate agent allowance. |
| [`VaneWalletFactory`](src/VaneWalletFactory.sol) | Creates and registers one policy wallet per owner. |
| [`VaneLens`](src/VaneLens.sol) | Provides read-only snapshots for the SDK and dashboard. |

## Cover and settlement

One cover unit represents one million output tokens. Before publishing to `VaneFeed`, divide the provider's USD price per million output tokens by the USD price of one USDC. Publish the result in six-decimal USDC base units. At $0.98 per USDC, a model price of $2.45 per million is 2.5 USDC, or `2500000` base units.

Use `currentSaleEpoch()` to find the open sale. `epochTimes(epoch)` returns the sale start, cover start, and cover end. Cover periods run back to back.

A position reserves `(ceiling − strike) × units` and pays `min(max(average − strike, 0), ceiling − strike) × units`. Anyone can call `settlePosition(id)` or `settleBatch(vault, epoch, limit)` from cover end onward. Failed payouts stay reserved for `claimPayout`.

Vault owners can call `withdrawUnlocked` at any time up to `availableCapital()`. Locked exposure and deferred payouts stay reserved. A withdrawal can reduce how much cover a live offer can sell.

## Lifecycle demo

Run `cd packages/contracts && pnpm demo:lifecycle` from the repository root to replay a spike month and a flat month. The demo forks Hedera Testnet through Hashio. Set `HEDERA_FORK_RPC_URL` to override the relay.

## Verification

Install Foundry, then run these commands from the repository root.

```sh
pnpm --filter @vane/contracts deps
pnpm --filter @vane/contracts build
pnpm --filter @vane/contracts format:check
pnpm --filter @vane/contracts test
```

The [integration suite](test/Protocol.t.sol) forks Hedera Testnet at block `43_922_759` with HTS emulation. It needs Testnet RPC and Mirror Node access. Set `HEDERA_FORK_RPC_URL` to use a different Testnet relay that serves the pinned block. For the full local app, see the [Anvil setup](../../README.md#local-anvil).

## Deployment and review

In `packages/contracts`, copy [.env.example](.env.example) to `.env` and fill in the Testnet RPC, sale timing, feed roles, and model prices. Leave time to fund vaults before the first sale. Set `VANE_USDC` to the Testnet facade `0x0000000000000000000000000000000000068cda` (token `0.0.429274`). Wallets and vaults associate through HTS at `0x167`. [Circle's Hedera USDC addresses](https://www.circle.com/multi-chain-usdc/hedera)

Set `VANE_FEED_COUNT` and fill in `VANE_FEED_<n>_PROVIDER`, `VANE_FEED_<n>_MODEL_ID`, `VANE_FEED_<n>_PRICING_URL`, and `VANE_FEED_<n>_PRICE` for each feed. Number the blocks from 1 through the count. For example, `VANE_FEED_COUNT=5` deploys and registers feeds 1 through 5. All initial feeds share `VANE_FEED_OWNER` and `VANE_REPORTER`.

Simulate the [deployment script](script/DeployVane.s.sol) from the repository root. Export `HEDERA_RPC_URL` to override the default Testnet relay.

```sh
pnpm --filter @vane/contracts run deploy:simulate
```

The script installs HTS emulation in Foundry's local EVM before collecting transactions. Both commands enable Mirror Node reads with `--ffi` and skip Foundry's second simulation, which would replay the transactions without the emulator.

The deployer owns the market. The broadcast command waits for each transaction to confirm before submitting the next and verifies the deployed contracts on Sourcify. Use your Foundry keystore alias or another Foundry wallet option.

```sh
pnpm --filter @vane/contracts run deploy:broadcast --account YOUR_KEYSTORE_ALIAS
```

Record the market, factory, lens, USDC, and feed addresses in the [Testnet manifest](deployments/hedera-testnet.json).
