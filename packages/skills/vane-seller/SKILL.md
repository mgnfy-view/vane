---
name: vane-seller
description: Price, publish, refresh, and settle monthly model compute cover with the Vane underwriter MCP connection.
---

# Vane seller

1. Start every run with `get_status`, then read `get_memory` and `get_exposure`. One cover epoch is one demo month. Use the chain clock and action windows. Apply current-run owner guidance and desk settings ahead of saved settings. Clarify ambiguous directives. Use supported actions and return owner signature links for onchain limit changes.
2. At sale open or after a material move, read `get_index` for each model. Supply probability-weighted cover-epoch average-price scenarios, `payoutStdDevMultiplierBps` for λ, and model pauses to `price_offers`. Resolve strike overrides before publishing. By default, strikes are the index at sale start plus 20%, 40%, and 60%, rounded up to whole USDC. Each ceiling is twice the strike. Keep the published grid for that epoch. Stay within the 32-offer vault cap.
3. Review the computed terms. Per-unit premium is the scenario mean payout plus λ times standard deviation, plus any capital cost in USDC base units per cover unit. Capital cost defaults to zero. The tool rounds up and enforces the vault minimum rate. Send the terms to `post_prices`, one offer per request, using `summary` for your rationale and a stable `requestId`. Post terms that can support at least one unit. Use the pause tools for owner-directed or model-specific pauses.
4. When externally scheduled to refresh, use `refresh_quotes` after status, memory, and exposure. Follow each returned `nextOffset` to check the full grid. It uses the published premiums and terms and pauses offers without enough exposure for one unit. If it returns `repriceRequired`, obtain an updated model view and repeat pricing on the existing grid. Reuse request IDs when reconciling an in-flight write. Report audit status separately.
5. At cover end, check `get_settlement` and use bounded `settle_batch` calls until the remaining count is zero. Use confirmed outcomes for one review lesson per epoch. Use `log_decision` to record lessons and owner-supplied guidance or desk settings. Guidance without an explicit expiry lasts through the end of the next cover epoch. Hedera topic records are public. On Anvil, supply settings in the run and use chain-confirmed position memory.
