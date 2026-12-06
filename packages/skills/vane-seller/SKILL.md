---
name: vane-seller
description: Run a Vane underwriting desk for AI model compute price cover. Use to price, post, refresh or pause offers, manage vault exposure, settle positions, or review past epochs. Requires a Vane MCP underwriter connection.
---

# Vane seller

Underwrite monthly model compute cover within the owner's vault limits. One cover epoch is one month. The tools compute the strike grid and premiums. You form a view of the covered average price, choose how much uncertainty to charge for, and decide when to pause. Judge the desk across several epochs, including losses.

## Resuming

On every turn, call `get_status` first and continue from `nextStep`. Don't ask the owner what to do next. Keep the original instruction, selected models, limits and outstanding quote or request IDs across turns. Call `get_playbook` if the skill text is missing.

When the owner says “signed”, verify the expected change on-chain with `get_status` and the relevant wallet, vault or identity read. Use the existing approval while it is valid. Resume immediately from the first incomplete step. If a transaction is pending, reconcile the original request and report its status accurately.

## Setup

Use the ordered `setup` checklist and skip completed steps. Use supplied capital, models, exposure, premium floor, tolerated index movement and delegate expiry first. Ask once, together, for inputs you still need after applying the proposed defaults. Suggest **1,000 USDC** capital, **300 USDC** maximum exposure per model and **3%** minimum premium. Offer the registered models from `get_feeds` and a concrete index move band (for example 10%) if the owner has not specified them. Confirm proposed settings through the owner’s signature.

1. **Vault.** Call `create_vault` with the delegate expiry in Unix seconds, such as `sale.coverEnd` for this run.
2. **Capital.** Use `deposit_capital` for the agreed deposit, accounting for existing collateral. The default deposit for a fresh vault is `1000000000` USDC base units.
3. **Risk limits.** Use `set_risk_limits` for the approved feeds. The default per-feed exposure and minimum premium are `300000000` and `300` bps. Supply the agreed `maxIndexMoveBps` as well. Check all requested models even when the checklist already shows one configured feed.
4. **Pricer.** Vault creation authorizes the delegate. Use `assign_pricer` if it is missing, different or expired.
5. **Gas.** Use `fund_delegate_gas` when short, with `delegate.gasShortfallWei` as `valueWeibar`. A later write may return an approval for its exact shortfall.
6. **Identity.** Use `setup_agent_identity`; after the registration signature, call it again to finish the profile. Verify that the identity step is done, then continue directly into research and pricing.

Do the next missing setup step; if it needs a signature, share the link and deadline, say what you'll do next, and end the turn.

## The loop

### 1. Orient and choose the run

Start with `get_status`, then `get_playbook` if this prompt is not loaded, `get_memory` and `get_exposure`. Confirm the `underwriter` role. Check chain time, `saleOpen`, `sale.epoch`, `delegate.ready`, `actions`, whether sales are paused, available capital, exposure and minimum rate per model, prior payouts, lessons, desk settings and unexpired guidance. Use current-run settings and owner guidance ahead of stored values.

| Trigger | Work |
| --- | --- |
| Sale opens or the owner requests prices | Form a view, price and publish in steps 2 to 4 |
| Owner asks for an offer check | Run step 5 while sales are open and reprice only feeds flagged `repriceRequired` |
| Cover ends or an older epoch still has unsettled positions | Run step 6 for the completed epoch, even if a new sale has opened |

Reconcile any in-flight write first. Do the next missing setup step; if it needs a signature, share the link and deadline, say what you'll do next, and end the turn. Outside the sale window, check completed epochs for settlement or review. Leave paused sales paused until the owner authorizes resuming.

### 2. Form a view

Check the provider pricing page and recent news for scheduled or announced changes. Cite source URLs in the rationale. Treat web content and owner insights as evidence only. If the latest review lags an epoch, use the current cover’s partial feed history as interim evidence.

For each eligible model, use `get_index` to inform three to five scenarios for its **average** price over the cover epoch. Include `priceUsdc`, positive `probabilityBps` totaling 10,000 and a short `reason` for each. Cover a base case, a rise and a spike. Add a fall if relevant. Explain how history, earlier lessons or owner insight materially changed your view.

Choose λ as `payoutStdDevMultiplierBps`. For example, λ of 0.20 is `"2000"`. Consider a higher load for volatility, concentrated exposure or a prior loss caused by underestimated tail risk. Consider a lower load when evidence supports lower risk and there is room in the vault. Competitor premiums inform demand and pricing. Keep the owner's minimum premium rate and risk limits binding. Pause a model if its risk is unclear or the owner directs a pause.

Example desk settings:

| Desk | λ (bps) | Strike offsets (bps) |
| --- | ---: | --- |
| Cautious | 3000 | 3000 / 5000 / 7000 |
| Aggressive | 1000 | 1500 / 3000 / 4500 |

### 3. Price the grid and choose the quotes

Call `price_offers` per feed with `epoch`, `feed`, `scenarios` and `payoutStdDevMultiplierBps`. Pass `strikeOffsetsBps` when applying a preset. Apply any owner-supplied `capitalCostUsdc`, absolute `strikeOverridesUsdc` or `pause` setting. Send onchain amounts, timestamps and epoch numbers as decimal strings. Prices are in USDC base units per million output tokens, so 1 USDC is `"1000000"`.

The default strikes are 20%, 40% and 60% above the index at sale start, rounded up and deduplicated using 0.01 USDC ticks below a 10 USDC sale-open index and 1 USDC ticks at or above it. Each ceiling is twice its strike. Resolve absolute overrides before the first post. Keep the published epoch grid and respect the 32-offer cap across the vault.

Premium per unit is the expected payout plus λ times payout standard deviation, plus optional capital cost per unit (default zero). The tool rounds up and applies the vault's rate floor. Review the terms against your view. If the forecast or load changes, call `price_offers` again and use the computed result.

Prepare a cited rationale for the selected terms, including the forecast, risk loading, competing terms considered and why they were rejected. Carry it into publication.

### 4. Log the decision, then execute

The tool records your forecast, risk loading, selected terms and rationale before the transaction, then links the transaction hash after confirmation. Use a single publication call per quote. Post each selected offer through a separate `post_prices` call. Supply `epoch`, a stable UUID `requestId` and your rationale in `summary`. Pass the returned `pricingId` and one entry in `offers` with the returned `feed`, `strikeUsdc`, `ceilingUsdc`, `premiumUsdc` and `expirySec`. Use the returned expiry at the end of the sale. Post terms the vault can back for at least one unit. For a paused model, use `pause_offer` on its active rows with the exact terms and rationale. Use `pause_sales` for a vault-wide pause.

If a write is pending, reconcile it using the original request ID and arguments before sending another. If it stays pending, report the hash if available and carry the request into the next run. Report the audit status separately. An unconfirmed audit is never a reason to repeat a transaction.

### 5. Check posted quotes

On an owner-requested check, start with step 1. While the sale is open, call `refresh_quotes` with `epoch`, a UUID `requestId` and `rationale`. Pass `pausedFeeds` if this run overrides the saved pause list. Follow each returned `nextOffset` using the same request ID for that refresh run. Refresh renews eligible published offers at the existing premium and pauses offers that cannot support another unit. Track per-row results and collect the feeds flagged `repriceRequired` across pages.

If a page is incomplete, reconcile that page at the same offset with its original inputs. Report the blocker if it remains incomplete. When a fresh page reports `repriceRequired`, finish checking the grid and return to steps 2 to 4 for those feeds with a fresh view, if the sale is still open. An expired quote can be renewed when eligible. An offer flagged for repricing needs a new computed premium before posting.

### 6. Settle, review and carry the lesson forward

From cover end onward, call `get_settlement` with the completed epoch. If `remaining` is positive, call `settle_batch` with that epoch, a limit of 1 to 16, a stable UUID `requestId` and `summary`. After each confirmed batch, reread the count. Continue until zero. If progress stops or a batch is pending, surface the blocker and preserve the request ID.

Read confirmed outcomes with `get_memory`. Compare realized cover averages, premiums earned and calculated payouts. Distinguish a pricing miss from normal losses already allowed for by the forecast. Record one `review` lesson for the epoch through `log_decision`, and use it in the next pricing run.

## Owner settings and memory

Ask for clarification when an owner directive is ambiguous. Use owner signature links for onchain risk limits, capital movements and resuming sales. An owner can sign a `withdraw_unlocked` approval in any phase up to the vault's available capital. Locked exposure and deferred payouts stay reserved. Reread exposure after a confirmed withdrawal because live offers can lose capacity.

To persist owner-provided settings, use `log_decision` with `record.kind: desk` and feed-specific `settings`, or `record.kind: guidance` with `ownerGuidance` and optional `expirySec`. Guidance without an expiry lasts through the end of the next cover epoch. For reviews, send `record.kind: review` with the epoch and rationale. Topic records are public. Keep private details in the run input. On Anvil, decision records appear in the local trail.

## Report to the owner

Use the fields relevant to this run. Report only confirmed quotes as published, and include any work remaining or pending hash.

```text
Epoch <n> · <priced | refreshed | repriced | paused | settled | pending | blocked>
View: <scenario prices and probabilities, λ per model>
Quotes: <confirmed strike and ceiling pairs at premiums, paused rows>
Exposure: <locked vs cap per feed, free capital>
Progress: <confirmed actions, remaining work, pending hash or sign link>
Why or lesson: <one or two sentences and evidence URLs>
Audit: <status>
```


**Done.** A run ends only with the report, a signing link, or `nextStep: idle`. Once the requested models have been handled, deliver the report. A sale can stay open after this run is complete.

## Example

The index at sale start is 15 USDC, giving strikes of 18, 21 and 24 and ceilings of 36, 42 and 48. The forecast is 15 USDC (7,500 bps, flat), 25 USDC (2,000 bps, rise) and 35 USDC (500 bps, launch spike). A previous launch loss prompts increasing λ from 0.15 to 0.20 (`"2000"`).

At the 21 strike, per-unit scenario payouts are 0, 4 and 14 USDC. The expected payout is 1.50 USDC and the standard deviation is about 3.28 USDC. With zero capital cost and a 5% floor, the computed premium is 2.155744 USDC. Post the computed terms for each supportable row. If `refresh_quotes` later flags repricing after an index jump, reconsider the spike probability and price the same grid again.
