# Vane contracts

Vane sells cover denominated in native Hedera USDC. Prices and premiums are in USDC base units per million output tokens, and each cover unit represents one million output tokens. A position reserves `(ceiling − strike) × units` before its premium reaches the vault. At cover end it pays `min(max(average − strike, 0), ceiling − strike) × units`. The index rounds its time-weighted average down to one USDC base unit before the payout calculation.

| Contract | Responsibility |
| --- | --- |
| `ModelFeed` | Records timestamped reporter prices for one model and supports historical price and average queries. `metadata()` returns the provider, API model ID, and pricing-source URL. `quoteToken()` returns the native USDC facade address. Both are fixed at deployment. The owner controls reporters and the per-update bound. |
| `UnderwriterVault` | Holds USDC and tracks locked and deferred payouts. The owner funds the vault and sets per-index limits. Enabling sales requires the index to declare the same USDC address as the vault. The pricer posts and cancels offers inside those limits. |
| `CoverMarket` | Creates one vault per owner, verifies and executes purchases, and settles each vault's positions against the epoch's fixed cover interval. |
| `PolicyWallet` | Enforces the epoch premium budget, 120% usage cap, and per-call premium ceiling across a purchase batch. The owner submits purchases above the agent threshold and controls withdrawals, limits, and agent access. |
| `PolicyWalletFactory` | Clones, initializes, associates, and registers one wallet per owner in one transaction. |

## Reporting model prices

`metadata().pricingUrl` points to the provider's USD price for API output tokens. For the demo, reporters use a fixed rate of **1 USDC per USD** for both the initial price and later updates. Take the USD price per million output tokens and multiply it by `1_000_000` to get the integer in USDC base units. For example, `$2.50` per million output tokens goes into `VANE_FIRST_MODEL_PRICE` or `reportPrice` as `2500000`.

This keeps the index tied to changes in the provider's published API price. Premiums and payouts use the USDC token identified by `quoteToken()`. The dollar value of a payout can vary with USDC's market price.

## Purchase and settlement

The market has one repeating series. Consecutive epochs start `VANE_COVER_SECONDS` apart. Each cover period starts as the previous one ends, so someone who buys both has uninterrupted cover. A sale opens `VANE_SALE_SECONDS` before its cover starts and closes at the start. The prior epoch can settle while the next epoch is covered. Use `epochTimes(epoch)` to read the four boundaries of the target epoch.

1. All vaults share the market's immutable epoch clock, so split purchases consume one wallet budget per epoch. The vault reserves capital across all outstanding positions, including renewals bought during current cover. Vault owners can fund before the first sale and during any settlement window. They can withdraw in those windows after the vault has released all open exposure. Deferred payouts stay reserved.
2. During a sale, a pricer posts a premium per unit for each epoch, model feed, strike, and ceiling. The vault enforces the premium floor, repricing bound on that offer, remaining exposure, and quote age. It checks recorded price movements since the quote, so a return to the quoted price does not revive an out-of-band offer. More than 16 recorded updates require a fresh quote. A vault owner can stop new sales for a model by setting its exposure limit to zero.
3. A buyer can cover several models in one `PolicyWallet.buyCover` batch. Each order names one model feed and one vault, sets a maximum premium, and settles against its own feed. If any order fails, the batch reverts in full. The market also accepts purchases funded directly by the caller. Payouts always go to the purchasing address.
4. The first purchase attempts to book one [HIP-1215 schedule](https://github.com/hiero-ledger/hiero-improvement-proposals/blob/main/HIP/hip-1215.md) for the vault and epoch at `0x16b`. It probes up to eight seconds in the settlement window, starting at cover end. The vault pays in HBAR. The vault owner can retry a failed booking before cover ends. After cover ends, anyone can call `settleEpoch`, `settleBatch`, or `settlePosition`. A failed USDC delivery stays reserved for `claimPayout`.

Vault and wallet creation call the [Hiero HTS association interface](https://github.com/hiero-ledger/hiero-contracts/blob/v0.2.0/contracts/token-service/IHederaTokenService.sol) at `0x167`. The [Hiero scheduling interface](https://github.com/hiero-ledger/hiero-contracts/blob/v0.2.0/contracts/schedule-service/IHRC1215.sol) defines the calls to `0x16b`. USDC transfers and allowances use the token's ERC-20 facade. [Circle lists](https://www.circle.com/multi-chain-usdc/hedera) testnet USDC as `0.0.429274` (`0x0000000000000000000000000000000000068cda`) and mainnet USDC as `0.0.456858` (`0x000000000000000000000000000000000006f89a`).

## Deployment and review

`script/DeployVane.s.sol` creates the market, wallet factory, and two model feeds. Copy [the environment example](.env.example) to `.env` and supply the deployment values. Export `HEDERA_RPC_URL` in your shell, then simulate with `forge script script/DeployVane.s.sol:DeployVane --rpc-url "$HEDERA_RPC_URL"`. The script accepts signing through Foundry's normal broadcast options.

| Inputs | Meaning |
| --- | --- |
| `VANE_USDC` | Native USDC facade address for the selected Hedera network, shared by the market and both model feeds |
| `VANE_FIRST_SALE_START` | Future Unix timestamp with time for vault setup and funding |
| `VANE_SALE_SECONDS`, `VANE_COVER_SECONDS`, `VANE_SETTLEMENT_SECONDS` | Sale lead time, cover length and spacing between epochs, and settlement window length. Set the sale lead time below the cover length to open each renewal partway through current cover. |
| `VANE_MAX_POSITIONS_PER_VAULT`, `VANE_SETTLEMENT_GAS_LIMIT` | Per-vault epoch position limit and gas budget for the scheduled batch |
| `VANE_FEED_OWNER`, `VANE_REPORTER`, `VANE_FEED_MAX_CHANGE_BPS` | Feed administration and authorized reporting configuration |
| `VANE_FIRST_MODEL_PRICE`, `VANE_SECOND_MODEL_PRICE` | Initial prices of the two model feeds |
| `VANE_FIRST_MODEL_PROVIDER`, `VANE_SECOND_MODEL_PROVIDER` | Provider names |
| `VANE_FIRST_MODEL_ID`, `VANE_SECOND_MODEL_ID` | Exact model IDs used by the providers' APIs |
| `VANE_FIRST_MODEL_PRICING_URL`, `VANE_SECOND_MODEL_PRICING_URL` | Public pricing sources, such as a provider's pricing page |

The underwriters then create their own vaults, configure supported model feeds, and fund them with USDC and HBAR. For the demo, one vault backs the frontier model and the other backs both models. Buyers create wallets through the factory and fund them with USDC. Reporter, pricer, and purchase logs supply the on-chain records for off-chain Hedera Consensus Service mirroring.

Run `make build`, `make test`, and `make fmt-check` from this directory. The integration suite uses local mocks at the Hedera system addresses. A testnet rehearsal still needs to verify clone and vault association, native USDC transfers, network timestamp behavior, and a fully booked batch within the scheduled gas budget. Confirm those limits before selecting deployment values. The design relies on the approved model feeds and their reporters. An oracle that stops answering can keep its own positions locked, while unrelated positions can settle individually.
