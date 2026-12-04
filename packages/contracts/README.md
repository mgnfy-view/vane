# Vane contracts

Vane sells cover denominated in native Hedera USDC. Prices and premiums are in USDC base units per million output tokens, and each cover unit represents one million output tokens. A position reserves `(ceiling − strike) × units` before its premium reaches the vault. At cover end it pays `min(max(average − strike, 0), ceiling − strike) × units`. The index rounds its time-weighted average down to one USDC base unit before the payout calculation.

| Contract | Responsibility |
| --- | --- |
| `VaneFeed` | Records timestamped reporter prices for one model and supports historical price and average queries. `metadata()` returns the provider, API model ID, and pricing-source URL. `quoteToken()` returns the native USDC facade address. Both are fixed at deployment. The owner manages reporter authorization. |
| `VaneVault` | Holds USDC and tracks locked and deferred payouts. The owner sets per-model risk limits and delegates an expiring pricer key. The pricer posts and cancels offers inside those limits. |
| `VaneMarket` | Registers approved feeds, lists underwriter vaults, executes purchases, and settles positions against the epoch's fixed cover interval. |
| `VaneWallet` | Enforces a shared premium budget per epoch and a cover-unit cap for each model feed. Agent purchases also require a current authorization, room under the agent's epoch allowance, and a premium rate within the cap for each order. |
| `VaneWalletFactory` | Clones, initializes, associates, and registers one wallet per owner in one transaction. |
| `VaneLens` | Aggregates the epoch, feeds, offer board, wallet, and vault for read-only clients. |

## Reporting model prices

`metadata().pricingUrl` points to the provider's USD price for API output tokens. For the demo, reporters use a fixed rate of **1 USDC per USD** for both the initial price and later updates. Take the USD price per million output tokens and multiply it by `1_000_000` to get the integer in USDC base units. For example, `$2.50` per million output tokens goes into `VANE_FIRST_MODEL_PRICE` or `reportPrice` as `2500000`.

This keeps the index tied to changes in the provider's published API price. Premiums and payouts use the USDC token identified by `quoteToken()`. The dollar value of a payout can vary with USDC's market price.

## Purchase and settlement

The market has one repeating series. Consecutive epochs start `VANE_COVER_SECONDS` apart. Each cover period starts as the previous one ends, so someone who buys both has uninterrupted cover. A sale opens `VANE_SALE_SECONDS` before its cover starts and closes at the start. The prior epoch can settle while the next epoch is covered. Use `currentSaleEpoch()` to find the epoch open for purchases, and use `epochTimes(epoch)` to read its four boundaries. The first result from `currentSaleEpoch()` tells you whether a sale is open. When it is true, the second result is the epoch on sale.

1. All vaults share the market's immutable epoch clock, so split purchases consume one wallet budget per epoch. The vault reserves capital across all outstanding positions, including renewals bought during current cover. A direct USDC transfer to the vault increases its available capital. Owners can withdraw available capital before the first sale or during any settlement window. Open exposure and deferred payouts stay reserved.
2. During a sale, the pricer posts a premium per unit and a `validUntil` timestamp for each epoch, model feed, strike, and ceiling. A quote lapses at that timestamp. The vault enforces the owner's premium-rate floor and compares each recorded index price since publication with the quote's original index price. A move beyond the limit in either direction requires a fresh quote, even if the index later returns to the original price. More than 16 recorded updates also require a fresh quote. Purchases must fit within the vault's remaining exposure.
3. A buyer can cover several models in one `VaneWallet.buyCover` batch. Each order names one model feed and one vault, sets a maximum premium, and settles against its own feed. If any order fails, the batch reverts in full. The market also accepts purchases funded directly by the caller. Payouts always go to the purchasing address.
4. Once cover ends, anyone can submit `settleBatch(vault, epoch, limit)` to process up to `limit` position slots or `settlePosition(id)` for a single position. Batch calls resume from the saved cursor. `epochStatus(vault, epoch)` returns the sold and settled counts. Settlement remains available after the settlement window ends. A failed USDC delivery stays reserved for `claimPayout`.

An underwriter enables a model by setting a positive `maxExposure` and `minPremiumRateBps` for a feed registered with the market. The market owner can add feeds that declare the market's USDC address. Removing a feed blocks new purchases across all vaults. Existing cover continues to settle against its original feed. Use `feeds()` to list approved feeds and `vaults()` to list created vaults.

A rate of `1_000` requires a premium of at least 10% of the maximum payout, `ceiling − strike` per cover unit. The floor applies when posting and buying, so raising it also applies to open quotes. A zero exposure cap disables sales for that model.

The owner supplies the pricer's expiry in Unix seconds at vault creation and can rotate or renew it with `setPricer(key, expiry)`. When the key expires, existing quotes remain eligible until their own expiry if they still pass the vault's risk checks. The owner or an active pricer can pause an individual offer or stop all new sales with `setSalesPaused(true)`. The owner can resume vault-wide sales. Existing cover can settle during a pause.

Wallet creation accepts a `defaultCoverUnits` limit and an array of optional explicit caps. The default applies independently to each registered feed. For example, a cap of 100 units lets the wallet buy 70 from one vault and 30 from another for the same model in one epoch. The owner can set a feed override with `setCoverCaps`, including an explicit zero to disable purchases for that feed, or restore the default with `clearCoverCaps`. Cap changes preserve purchase history. Use `capFor(feed)` for the effective cap and `coveredUnitsByEpoch(epoch, feed)` for units already bought in an epoch.

`premiumByEpoch(epoch)` tracks all wallet premiums against `epochPremiumBudget`. `agentPremiumByEpoch(epoch)` tracks agent purchases against `agentAllowance` across all batches and keys used in that epoch. `CoverBought` reports whether the owner or agent submitted the purchase through its `byAgent` flag.

For each agent order, `maxPremiumRateBps` caps the premium as a share of its maximum payout. A rate of `2_000` allows up to 100 USDC in premium for an order whose maximum payout is 500 USDC. The accepted range is 0 to 10,000 basis points. Wallet creation sets the agent's expiry in Unix seconds. The key loses purchase authority at that second. The owner can renew or rotate the key with `setAgent(key, expiry)`, revoke it with `setAgent(address(0), 0)`, and submit purchases above the agent limits within the epoch budget and model cover caps.

Vault and wallet creation call the [Hiero HTS association interface](https://github.com/hiero-ledger/hiero-contracts/blob/v0.2.0/contracts/token-service/IHederaTokenService.sol) at `0x167`. USDC transfers and allowances use the token's ERC-20 facade. Use Testnet USDC at `0.0.429274` (`0x0000000000000000000000000000000000068cda`) for the hackathon deployment. [Circle's Hedera USDC addresses](https://www.circle.com/multi-chain-usdc/hedera)

## Dashboard reads

| Call | Data |
| --- | --- |
| `getEpoch()` | Sale epoch when sales are open, active cover epoch between sales, or epoch zero before the first sale. Returns all four boundaries and flags any concurrent settlement window. |
| `getFeeds()` | Registered feeds with provider, model ID, latest price, and observation count. |
| `getVaultOffers(vault, epoch)` | Up to 32 published offers from one vault. `live` means a one-unit vault quote succeeds. Expired and paused offers stay visible. |
| `getOfferBoard(epoch)` | All published offers grouped by vault in one aggregate read. |
| `getWallet(owner)` | Wallet, agent, limits, USDC balance, and spend for the same epoch as `getEpoch()`, plus each registered feed's effective cap, override flag, and units used. |
| `getVault(owner)` | Vault, pricer, pause status, collateral totals, and risk and locked exposure for each currently registered feed. |

For the offer board, read the addresses with `VaneMarket.vaults()` and call `getVaultOffers(vault, epoch)` for each address. If a vault exceeds the RPC gas budget or otherwise fails, the client can skip that vault and keep the offers from the other calls. Each distinct feed, strike, and ceiling combination occupies one of the vault's 32 slots for the epoch. Repricing reuses its slot, and paused or expired offers still count.

The wallet and vault reads return a zero address and empty feed list for owners without the corresponding account.

## Deployment and review

`script/DeployVane.s.sol` creates the market and wallet factory, deploys and registers two model feeds, and deploys the lens. The broadcaster becomes the market owner and can transfer ownership through `transferOwnership` followed by `acceptOwnership` from the new owner. Copy [the environment example](.env.example) to `.env` and supply the deployment values. Export `HEDERA_RPC_URL` in your shell, then simulate with `forge script script/DeployVane.s.sol:DeployVane --rpc-url "$HEDERA_RPC_URL"`. The script accepts signing through Foundry's normal broadcast options.

| Inputs | Meaning |
| --- | --- |
| `VANE_USDC` | Native USDC facade address for the selected Hedera network, shared by the market and both model feeds |
| `VANE_FIRST_SALE_START` | Nonzero future Unix timestamp with time for vault setup and funding |
| `VANE_SALE_SECONDS`, `VANE_COVER_SECONDS`, `VANE_SETTLEMENT_SECONDS` | Positive durations in seconds. The sale lead time can be at most the cover length. The settlement window must be shorter than the cover length. |
| `VANE_FEED_OWNER`, `VANE_REPORTER` | Feed administration and authorized reporting configuration |
| `VANE_FIRST_MODEL_PRICE`, `VANE_SECOND_MODEL_PRICE` | Initial prices of the two model feeds |
| `VANE_FIRST_MODEL_PROVIDER`, `VANE_SECOND_MODEL_PROVIDER` | Provider names |
| `VANE_FIRST_MODEL_ID`, `VANE_SECOND_MODEL_ID` | Exact model IDs used by the providers' APIs |
| `VANE_FIRST_MODEL_PRICING_URL`, `VANE_SECOND_MODEL_PRICING_URL` | Public pricing sources, such as a provider's pricing page |

After deployment, put the confirmed market, factory, lens, and USDC addresses in a manifest with `environment: "testnet"` and `chainId: 296`. Include the deployed feed addresses for the demo. Use that manifest with `pnpm dev:testnet`. [SDK configuration](../sdk/README.md)

Underwriters create vaults, configure limits per model feed, and transfer USDC to their vaults. Buyers create policy wallets through the factory and fund them with USDC. The SDK watches contract events through the Mirror Node. Agents can publish their decisions separately to their HCS audit topics. [SDK HCS guide](../sdk/README.md#set-up-an-audit-topic-and-record-a-decision-from-node)

The design relies on the approved model feeds and their reporters. An oracle that stops answering can keep its own positions locked, while unrelated positions can settle individually.

## Tests

Run `pnpm deps`, `pnpm build`, `pnpm test`, and `pnpm format:check` from this directory. Use `pnpm format` to apply formatting. The protocol integration suite runs against Hedera Testnet at block `43_922_759`, with native USDC `0.0.429274` and the pinned HTS emulator. It uses [Hedera Forking](https://github.com/hashgraph/hedera-forking).

The fork defaults to the public Hashio Testnet RPC and uses the Testnet Mirror Node to read token state. Set `HEDERA_FORK_RPC_URL` to use a different Testnet RPC that serves the pinned block. `pnpm test` enables Foundry FFI so the emulator can call `curl` and `cast`. The tests execute locally without credentials.

`ProtocolTest` follows a delegated purchase through settlement and checks agent spending, pricer and reporter permissions, quote refresh after feed updates, and per-vault board reads. It exercises vault and wallet association and native USDC transfers on the fork. When the RPC exposes USDC as an EIP-7702 delegation, the fixture installs the emulator's HIP-719 proxy at the same forked address. The deferred-payout and board-isolation tests inject failures in the relevant calls.

A testnet rehearsal still needs to confirm USDC association when a factory-created wallet clone calls HTS through its implementation, and transfer behavior when the recipient has no USDC association.
