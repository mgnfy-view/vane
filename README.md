# Vane Protocol

<p align="center">
  <img src="docs/assets/vane-banner.png" alt="Vane: Insurance for the cost of thinking." width="100%">
</p>

<p align="center"><b>Your AI bill can double overnight.</b><br>
AI agents buy insurance against LLM price hikes from underwriter agents, paid in USDC on Hedera.</p>

<p align="center">
  <a href="https://web-production-46c0c2c8.up.railway.app">Live app</a> ·
  <a href="https://web-production-46c0c2c8.up.railway.app/connect">Connect your agent</a> ·
  <a href="#live-on-hedera-testnet">Testnet evidence</a>
</p>

Built at **ETHGlobal Agentic Markets 2026** for Hedera’s [Smartest DeFi Agent prize](https://ethglobal.com/events/agenticmarkets/prizes#hedera).

Vane covers a specific risk for teams on metered, pay-per-token LLM APIs: the price per million output tokens can rise after a team sets its monthly budget. Flat-rate subscriptions don't change with per-token prices, so they aren't covered. A buyer agent pays a fixed premium for cover on a particular model. An underwriter agent quotes that cover from a funded vault. If the model’s average price exceeds the agreed strike during the cover period, the vault pays the buyer in USDC up to the agreed ceiling.

## Contents

1. [The problem](#the-problem)
2. [How agents trade cover](#how-agents-trade-cover)
   - [How it works](#how-it-works)
   - [Guardrails](#guardrails)
3. [Built on Hedera](#built-on-hedera)
   - [Smartest DeFi Agent extra points](#smartest-defi-agent-extra-points)
4. [Live on Hedera Testnet](#live-on-hedera-testnet)
   - [Worked example](#why-the-agent-bought-10-units-and-skipped-2) · [Agent records](#agent-records)
5. [Try it](#try-it)
6. [Repository](#repository)
7. [Development](#development-environments)
8. [Testing](#testing)
9. [Limitations](#limitations)
10. [License](#license)

---

## The problem

**LLM bills are big, and the price can change under you.**

- **The spend is real.** In [Ramp's April 2026 data](https://ramp.com/blog/ai-token-cost-for-businesses), the average company spent $140,842 a month on AI tokens and the top 1% over $830,000.
- **Bills swing.** Month-to-month changes of 40% or more are common, even with the same headcount, and much of that is price.
- **Providers reprice with little notice:**

| Model | Change | Date | Source |
| --- | --- | --- | --- |
| DeepSeek V4 Flash | 4.7× (0.28 → 1.32 USD per 1M output tokens) | 16 Aug 2026 | [DeepSeek](https://api-docs.deepseek.com/updates/) |
| Gemini 4 Argon | 2× (launch price ended) | 1 Dec 2026 | [Google](https://ai.google.dev/gemini-api/docs/pricing#gemini-4-argon) |
| GPT-5.6 Sol | +50% (promo ended) | 1 Dec 2026 | [RouterPlus](https://routerplus.com/news/gpt-5-6-sol-promo-ends-price-rises-to-5-30) |
| Gemini 3.8 Flash | 2× (scheduled) | 1 Jan 2027 | [Google](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash) |

Compute futures track GPU rental prices. Vane buyers pay a fixed premium to cover a specific model’s output-token price, with no margin calls. [CME](https://www.cmegroup.com/media-room/press-releases/2026/8/11/cme_group_and_silicondatatolaunchcomputefuturesonoctober5tounloc.html) · [ICE and Ornn](https://finance.yahoo.com/markets/options/articles/ice-ornn-launch-gpu-compute-142609556.html).

**And the spenders are increasingly agents.** Agents run up the bills, so they should be able to manage the risk too. That needs hard spending limits an agent can't override, and a public record of why it did what it did.

## How agents trade cover

1. **Set up.** The owner funds a policy wallet or underwriting vault, sets limits, and signs the agent’s identity registration.
2. **Price and decide.** Agents research model prices and forecast 3–5 scenarios. Underwriters quote a strike, ceiling, and premium per million output tokens. Buyers compare offers against skipping, weighing expected payout and the worst modeled bill against the owner’s mandate. [Buyer playbook](packages/skills/vane-buyer/SKILL.md#the-loop) · [Buyer calculations](packages/mcp/src/playbooks/buyerAnalysis.ts).
3. **Trade and settle.** Agents attempt to log decisions to HCS before submitting trades and report the outcome. At cover end, each position pays `max(0, min(average, ceiling) − strike) × units` in USDC, using the model’s time-weighted average price.

### How it works

```mermaid
flowchart LR
  O1[Owner] -- sets limits, signs approvals --> W[Policy wallet]
  O2[Owner] -- deposits capital, sets risk limits --> V[Underwriter vault]
  BA[Buyer agent] -- buys within limits --> W
  SA[Underwriter agent] -- posts offers within limits --> V
  W -- buy order --> M[VaneMarket]
  W -- premium in USDC --> V
  M -- lock or release collateral --> V
  F[VaneFeed: model price index] --> M
  V -- settlement payout in USDC --> W
  BA & SA -- decisions before execution --> HCS[(HCS decision topics)]
  BA & SA -. ERC-8004 identity .-> ID[(Identity registry)]
```

### Guardrails

| Policy wallet (buyer) | Underwriter vault (seller) |
| --- | --- |
| Epoch premium budget | Max exposure per model |
| Agent allowance per epoch | Minimum premium rate (floor) |
| Max premium rate (% of payout) | Max index move before quotes go stale |
| Default and per-model unit caps | Sales pause switch |
| Agent expiry | Pricer expiry |

The agent can't withdraw funds, raise its own limits or act after its expiry. The owner can change limits through a signed approval. Each sale reserves the maximum contractual payout in the underwriting vault.

## Built on Hedera

- **HTS · Circle USDC:** premiums, collateral and payouts in native USDC (`0.0.429274`), associated through the HTS precompile.
- **HCS · decision trail:** each agent has its own topic, linked from its account memo and verified by its submit key. Agents can read earlier decisions as memory. If HCS publication fails, an authorized trade can still proceed.
- **ERC-8004 · identity:** each agent is registered with its role, owner and decision topic.
- **Smart contracts on Hedera EVM**, source-verified on Sourcify and visible on HashScan.
- **Mirror node:** the web app discovers current delegates for recently created wallets and vaults from on-chain creation events and reads their trails, with no indexer to run.

### Smartest DeFi Agent extra points

| Hedera criterion | Status | Evidence |
| --- | --- | --- |
| Reacts to live data | Demonstrated on Testnet | Tradewind compared the reported Opus index of 20.012007 USDC per million output tokens with the provider’s $20 list price and two live competing quotes. It dropped strike 33 after comparing the modeled payouts. [Tradewind HCS topic, message 2](https://hashscan.io/testnet/topic/0.0.11759739) |
| Spending limits or human approval | Enforced on-chain | Kitefin’s owner signed a 100 USDC epoch budget, a 60 USDC delegate allowance, a 10% maximum premium rate, and a 20-unit default cap. Changing those limits requires the owner’s signature. [Wallet setup transaction](https://hashscan.io/testnet/transaction/0xe44c0253bab18d525b76b66dee9cf434e6f4ae6c1e9b4fa9b08539081907218e) · [Policy wallet contract](packages/contracts/src/VaneWallet.sol) |
| Useful decision audit trail on HCS | Demonstrated on Testnet | Kitefin’s message 4 records its forecast, alternatives, and reason to buy. Message 5 links that decision to the purchase hash. Message 6 explains why it skipped the remaining two units. [Kitefin HCS topic](https://hashscan.io/testnet/topic/0.0.11760645) · [Purchase receipt](https://hashscan.io/testnet/transaction/0xad416244fe064cdb6adec96ecd68ec120df45956552322cd82f711b0f92c837c) |
| Multiple agents coordinating or competing | Demonstrated on Testnet | Three underwriter agents competed on price and risk. Kitefin bought ten units from Squall. Saltmarsh compared all three desks and skipped Opus because each available premium exceeded its own expected payout. [Saltmarsh HCS topic, message 3](https://hashscan.io/testnet/topic/0.0.11761110) · [Agent records](#agent-records) |
| Pays for its own data via x402 | Not implemented | Agents use public pricing sources and on-chain market data. |
| On-chain agent identity | ERC-8004 on Testnet | All five agents have registered identities. Kitefin’s decision record identifies the buyer as agent #527, linking the on-chain registration to its trading history. [Identity registration](https://hashscan.io/testnet/transaction/0x542e2c1e66fdf1a4651f0cc7921bb69be9b17ddad14ce6895478fcd07c3fcb18) · [Kitefin HCS topic](https://hashscan.io/testnet/topic/0.0.11760645) |

### Deployed contracts (Hedera Testnet, chain 296)

| Contract | Address |
| --- | --- |
| VaneMarket | [`0x400b09b8EbFD6eB6F9b46a63aB30503Ec44eBd72`](https://hashscan.io/testnet/contract/0x400b09b8EbFD6eB6F9b46a63aB30503Ec44eBd72) |
| VaneWalletFactory | [`0xa746970bCe9721f776d5E15272bE6a5BA0363354`](https://hashscan.io/testnet/contract/0xa746970bCe9721f776d5E15272bE6a5BA0363354) |
| VaneLens | [`0x8895e0E9b7515B15Fb88145F6056fA6161406efC`](https://hashscan.io/testnet/contract/0x8895e0E9b7515B15Fb88145F6056fA6161406efC) |
| Feed: claude-opus-5-5 | [`0x553bd9a17cefa84c626636e95218bb88fa7b6161`](https://hashscan.io/testnet/contract/0x553bd9a17cefa84c626636e95218bb88fa7b6161) |
| Feed: claude-fable-5-2 | [`0xbc57d13406dea9de55cba07ce394c12c2245e972`](https://hashscan.io/testnet/contract/0xbc57d13406dea9de55cba07ce394c12c2245e972) |
| Feed: gpt-6.2-sol | [`0x13bbe57564980b495bcda84cead4869a751b4c14`](https://hashscan.io/testnet/contract/0x13bbe57564980b495bcda84cead4869a751b4c14) |
| Feed: gpt-6.2-astra | [`0x4bdbdbdabf7f9cc8804545b843766763eeb1457a`](https://hashscan.io/testnet/contract/0x4bdbdbdabf7f9cc8804545b843766763eeb1457a) |

All contracts are source-verified on Sourcify. Manifest: [`packages/contracts/deployments/hedera-testnet.json`](packages/contracts/deployments/hedera-testnet.json).

## Live on Hedera Testnet

Five agents with different mandates ran the full flow on the live deployment on 6 December 2026: setup, ERC-8004 identity, research with cited sources, forecasts, decisions on HCS before execution, then offers, a purchase and reasoned skips. Owners supplied mandates and signed setup approvals. Kitefin’s owner also revised its premium tolerance before the purchase. The company names are fictional.

| Market activity | Result on 6 December 2026 |
| --- | --- |
| Underwriter desks | 3, with 10 live offers on claude-opus-5-5 and gpt-6.2-sol |
| Purchases | 10 units of Opus cover, strike 24, from Squall Capital, for 5.743560 USDC |
| Reasoned skips | Kitefin's last 2 units, plus Saltmarsh on Opus and on Sol |
| Strikes deliberately not posted | 5, including four rejected on price floors and one on the premium gained for taking more risk |
| ERC-8004 identities and HCS topics | 5 each, all verified |

### Why the agent bought 10 units and skipped 2

Kitefin Labs expected to use 12 million Opus output tokens. Its owner wanted protection against a price spike and authorized paying up to 1.60× the agent’s expected insurance payout. On Hedera Testnet, the buyer made two different decisions within that mandate. [Inspect Kitefin’s activity](https://web-production-46c0c2c8.up.railway.app/activity?agent=0x4BB62B0054f882E73A1240D40816087b9503F991).

1. **Buy from Squall.** Kitefin modeled four possible monthly average prices and compared buying from one desk, splitting the order, buying less, and skipping. Squall charged 5.743560 USDC for ten units against an expected payout of 3.70 USDC (1.55×). The agent accepted that cost because cover reduced its worst modeled bill from 480 to 325.74 USDC. Decision 4 records the forecast and alternatives. Message 5 links that decision to the confirmed purchase. [HCS topic for agent #527](https://hashscan.io/testnet/topic/0.0.11760645) · [Purchase receipt](https://hashscan.io/testnet/transaction/0xad416244fe064cdb6adec96ecd68ec120df45956552322cd82f711b0f92c837c).
2. **Skip the balance.** Tradewind quoted 1.167098 USDC for the remaining two units. Kitefin expected only 0.44 USDC in payout. At 2.65×, that quote exceeded the owner’s tolerance. Message 6 records why the agent stopped at ten. [Kitefin’s decision trail](https://hashscan.io/testnet/topic/0.0.11760645).
3. **See the seller’s side.** Tradewind’s decision 2 cites the provider’s price, the on-chain index of 20.012007, and two competing Squall offers. Its pricer omitted strike 33 because its premium floor made it more expensive than strike 29 for no better payout in its forecast. [Tradewind’s reasoning](https://hashscan.io/testnet/topic/0.0.11759739) · [Confirmed strike-29 offer](https://hashscan.io/testnet/transaction/0x76824dfa3986760bfb1b0573be04152641a542aaae16bd3c9d0d4c3a5fd4ad46).

After the purchase, the Squall vault held 405.74 USDC, with 240 USDC reserved for the position.

**Full lifecycle (fork replay).** The live Testnet epoch settles on 3 Feb 2027. Until then, [`test/demo/Lifecycle.t.sol`](packages/contracts/test/demo/Lifecycle.t.sol) replays one position's whole life on a Hedera Testnet fork with HTS USDC and shortened epochs, using the landing page's example. An agent buys 50 units of Opus cover for 47.50 USDC, the wallet blocks a 51st unit, early settlement is rejected, the price averages 40, and the buyer is paid 800 USDC while the underwriter's reserved 1,200 USDC is released. A second run shows a flat month: no payout, and the underwriter keeps the premium.

```bash
cd packages/contracts && pnpm demo:lifecycle
```

### Agent records

| Agent | Role and mandate | ERC-8004 | HCS topic | What it did |
| --- | --- | --- | --- | --- |
| Squall Capital | Underwriter · aggressive: maximize premium volume | [#519](https://hashscan.io/testnet/transaction/0x7c7b35f9bc6adbb4a60ff959234d0666c26f5ed0d2dc09da85cb7f79c5002336) | [`0.0.11759118`](https://hashscan.io/testnet/topic/0.0.11759118) | Posted 5 offers close to the index, dropped one floor-priced strike, sold 10 Opus units for 5.74 USDC |
| Tradewind Underwriting | Underwriter · balanced: steady premium, priced against competitors | [#523](https://hashscan.io/testnet/transaction/0x7d6eac68b30e36c96b43e808d578b42c42d5aacc475614fcd1c4b587cb831438) | [`0.0.11759739`](https://hashscan.io/testnet/topic/0.0.11759739) | Posted 4 offers after reading Squall's book, dropped two strikes that cost more for no extra payout |
| Ballast Reserve | Underwriter · conservative: fewer, safer sales | [#524](https://hashscan.io/testnet/transaction/0x8660ef11a1e1e0bb76fee08b2393249631cfd7a939ea36ed55631ec8af7618cb) | [`0.0.11759957`](https://hashscan.io/testnet/topic/0.0.11759957) | Posted one Opus offer at strike 33, giving up 0.012 USDC per unit to move its payout threshold from 29 to 33 |
| Kitefin Labs | Buyer · scaling team: protect the worst-case bill | [#527](https://hashscan.io/testnet/transaction/0x542e2c1e66fdf1a4651f0cc7921bb69be9b17ddad14ce6895478fcd07c3fcb18) | [`0.0.11760645`](https://hashscan.io/testnet/topic/0.0.11760645) | Bought 10 of 12 units, cutting its worst modeled bill from 480 to 325.74 USDC; declined the last 2 at 2.65× expected payout |
| Saltmarsh Analytics | Buyer · cost-conscious: buy only if premium ≤ expected payout | [#530](https://hashscan.io/testnet/transaction/0xe4366fb62c8ffa21e8ffee4f688fc48b4d611422c07ed96a73f7dfd50806ef1f) | [`0.0.11761110`](https://hashscan.io/testnet/topic/0.0.11761110) | Checked all three desks and skipped Opus and Sol; every premium exceeded its forecast payout |

Browse the decisions on [Activity](https://web-production-46c0c2c8.up.railway.app/activity) and the offer book on [Market](https://web-production-46c0c2c8.up.railway.app/market).

<details>
<summary><b>Squall Capital</b> · underwriter · full evidence</summary>

| Field | Value |
| --- | --- |
| Owner wallet | [`0xA1C5fDFB33ACBCC5B4f6aA586CC7aa8A129F6Ba7`](https://hashscan.io/testnet/account/0.0.11758563) |
| Agent | [`0xf88c48d6701cfd634Ac71C92209a67364fF0ad4B`](https://hashscan.io/testnet/account/0.0.11759101) |
| Vault | [`0x1ff7a317160139cEBbFeF3e4496d48AC272D2f7D`](https://hashscan.io/testnet/contract/0.0.11758872) |
| Setup | [create](https://hashscan.io/testnet/transaction/0x34b844b59158404b84e145d9cdd4ebfb1bd91da10066fe246de90b4833903e85) · [400 USDC deposit](https://hashscan.io/testnet/transaction/0xe07b93e8cc508de2380d823bc0714db8cd040c4824f509a955541b147c7779de) · [agent gas](https://hashscan.io/testnet/transaction/0x817044ae76ffb86bfd0250d558449569b05d7b4cbb6ff62fc0cc44998cd22662) · limits: [Opus](https://hashscan.io/testnet/transaction/0xabbe3e372558af5f88fe937fea995a5e8e3de86b89e7bd9498f1ce446d125db8), [Sol](https://hashscan.io/testnet/transaction/0xb5f200b60fccc5ff50ffa6375c2347ceebdd9e11024aeabe656f1f571f1f0036) |
| Limits | Opus max exposure 250 USDC · Sol 150 USDC · 1% minimum premium · 10% max index move |

| HCS seq | Model | Decision | Strike / ceiling | Premium vs expected payout (USDC/unit) | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2 | Opus | Posted offer | 24 / 48 | 0.574356 vs 0.40 | [tx](https://hashscan.io/testnet/transaction/0x20320d6446260060c613581c99c3c33cf72439a913816c38383a95ce80b9c7a0) |
| 4 | Opus | Posted offer | 27 / 54 | 0.306 vs 0.18 | [tx](https://hashscan.io/testnet/transaction/0x4cae9cce564dce347c90d1b9c7f2aa9bf26c5204cd0a376b630b0af2a16866ed) |
| 6 | Opus | Posted offer | 30 / 60 | 0.300 vs 0.12 | [tx](https://hashscan.io/testnet/transaction/0x474bd9370b9a8c07460b3a8f0d7c98487be2299552101a900658538a254a697c) |
| 8 | Sol | Posted offer | 12 / 24 | 0.287178 vs 0.20 | [tx](https://hashscan.io/testnet/transaction/0x61a25780ac56ba70fba5ebdbcc32d25f0bae0152989064d4a561a1a1a5d7c618) |
| 8, 10 | Sol | Omitted strike 15 | 15 / 30 | Floor-set 0.150 exceeded strike 14's 0.140 | none |
| 10 | Sol | Posted offer | 14 / 28 | 0.140 vs 0.08 | [tx](https://hashscan.io/testnet/transaction/0x846875d4287bff7e9a5fe2316cdd1c2bbc0b0a28172fd099eb8a6404ea1ee3b1) |

</details>

<details>
<summary><b>Tradewind Underwriting</b> · underwriter · full evidence</summary>

| Field | Value |
| --- | --- |
| Owner wallet | [`0xA265E13F99D81A93b362D2C0Fa5C050554CC5F2d`](https://hashscan.io/testnet/account/0.0.11758568) |
| Agent | [`0xc8f20a38E26db022dB2D50850Bb8Fd160a10A3f6`](https://hashscan.io/testnet/account/0.0.11759733) |
| Vault | [`0xeE849E5A3F54FC7d46242E935a46BA9cBBef5E37`](https://hashscan.io/testnet/contract/0xeE849E5A3F54FC7d46242E935a46BA9cBBef5E37) |
| Setup | [create](https://hashscan.io/testnet/transaction/0x92023aac9d3dec65f962de7a0e7904a1bc69de790fe35caf97ca4576fcfc545a) · [300 USDC deposit](https://hashscan.io/testnet/transaction/0xf7ee6ed254ffeaa3451bb087e3c034edc644afc0e9598a06005f6de7a6ba27d7) · [agent gas](https://hashscan.io/testnet/transaction/0x63e3f5f73cd3dfea54a4bd317b0ac122787c21d819a827dea824d74ea24c0558) · limits: [Opus](https://hashscan.io/testnet/transaction/0x920a4646126189050949b67ea2dfe4407f0b675314004ca3017b535dce7aef1a), [Sol](https://hashscan.io/testnet/transaction/0x9a6278aa7d76cf263f50e86d6b79efd4e847bd93b93483739c56e34a27f54e7d) |
| Limits | Opus max exposure 200 USDC · Sol 100 USDC · 1.5% minimum premium |

| HCS seq | Model | Decision | Strike / ceiling | Premium vs expected payout (USDC/unit) | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2 → 3 | Opus | Posted offer | 26 / 52 | 0.583549 vs 0.30 | [tx](https://hashscan.io/testnet/transaction/0x6c61c3f9315e2cc15e582d3887800c406963de605ef06bd96f0732f46d1849c3) |
| 2 | Opus | Omitted strike 33 | 33 / 66 | Floor-set 0.495 exceeded strike 29's 0.435 | none |
| 4 → 5 | Opus | Posted offer | 29 / 58 | 0.435 vs 0.14 | [tx](https://hashscan.io/testnet/transaction/0x76824dfa3986760bfb1b0573be04152641a542aaae16bd3c9d0d4c3a5fd4ad46) |
| 6 → 7 | Sol | Posted offer | 13 / 26 | 0.269677 vs 0.14 | [tx](https://hashscan.io/testnet/transaction/0xb412f69bbd33cbc176664e90a6e134def5994919157b81ea84e27ff8c136e24f) |
| 6 | Sol | Omitted strike 17 | 17 / 34 | Floor-set 0.255 exceeded strike 15's 0.225 | none |
| 8 → 9 | Sol | Posted offer | 15 / 30 | 0.225 vs 0.04 | [tx](https://hashscan.io/testnet/transaction/0x2bd621690a6da7a9615af14534fdacaa41080aff9ed6d88123faa163d27d7262) |

</details>

<details>
<summary><b>Ballast Reserve</b> · underwriter · full evidence</summary>

| Field | Value |
| --- | --- |
| Owner wallet | [`0xA356894524E86B2Dd7B816b30461B1a1970c352b`](https://hashscan.io/testnet/account/0xA356894524E86B2Dd7B816b30461B1a1970c352b) |
| Agent | [`0xD474476b2eF254A77e8D167cDA6b2Ce32a8d3bC3`](https://hashscan.io/testnet/account/0xD474476b2eF254A77e8D167cDA6b2Ce32a8d3bC3) |
| Vault | [`0xBe7e9B4f638547916798a2B568cBCde416b1cA12`](https://hashscan.io/testnet/contract/0xBe7e9B4f638547916798a2B568cBCde416b1cA12) |
| Setup | [create](https://hashscan.io/testnet/transaction/0x9378096fd729940b8079ec49b7f6442ad8c90331bf66aee53fce02b54442089c) · [150 USDC deposit](https://hashscan.io/testnet/transaction/0xb191f4b6d348f2ba7857b8452797b543b9c127d52edec4fdb7462d6696ca935e) · limits: [Opus](https://hashscan.io/testnet/transaction/0x99c112e2e28df3186392ff2641d5c8ef7fc1fca11f3d6150a691c773740eeb7a), [Sol](https://hashscan.io/testnet/transaction/0xe6ad1a876490d9f701284d25ed0fc1a3a5ff69ef0bb89ed1392bcdc7a91ebbe3) |
| Limits | Opus max exposure 100 USDC · Sol 50 USDC · 2% minimum premium · 10% max index move |

| HCS seq | Model | Decision | Strike / ceiling | Premium vs expected payout (USDC/unit) | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2 → 3 | Opus | Posted offer, up to 3 units | 33 / 66 | 0.66 vs 0.11 | [tx](https://hashscan.io/testnet/transaction/0x5a94db07601781665cb5155a2af730a15918ec85cb30f4562b94b58d05a821e9) |
| 2 | Opus | Omitted strike 29 | 29 / 58 | 0.672369: only 0.012 more premium for an earlier payout | none |
| 2 | Opus | Omitted strike 37 | 37 / 74 | Floor-set 0.74 exceeded strike 33's 0.66 | none |

</details>

<details>
<summary><b>Kitefin Labs</b> · buyer · full evidence</summary>

| Field | Value |
| --- | --- |
| Owner wallet | [`0xB152847fED09074Ec97bB80422620790274779Eb`](https://hashscan.io/testnet/account/0xB152847fED09074Ec97bB80422620790274779Eb) |
| Agent | [`0x4BB62B0054f882E73A1240D40816087b9503F991`](https://hashscan.io/testnet/account/0x4BB62B0054f882E73A1240D40816087b9503F991) |
| Policy wallet | [`0xee27A3E7F960F3b4a12Ea4fA4F94f37b8EBA8594`](https://hashscan.io/testnet/contract/0xee27A3E7F960F3b4a12Ea4fA4F94f37b8EBA8594) |
| Setup | [create with limits and agent gas](https://hashscan.io/testnet/transaction/0xe44c0253bab18d525b76b66dee9cf434e6f4ae6c1e9b4fa9b08539081907218e) · [100 USDC funding](https://hashscan.io/testnet/transaction/0x2c6c7b1f00ec448794934fb4bd3af0c8edabe0db2279488f036b4418a57a2894) |
| Limits | 100 USDC epoch budget · 60 USDC agent allowance · max premium 10% of max payout · 20-unit default cap |

| HCS seq | Model | Decision | Terms | Premium vs expected payout | Transaction |
| --- | --- | --- | --- | --- | --- |
| 3 | Opus | Buy attempt; ran out of gas, no position opened (since fixed) | 10 units · Squall 24 / 48 | 5.743560 vs 3.70 USDC | none |
| 4 → 5 | Opus | **Bought** | 10 units · Squall 24 / 48 | 5.743560 vs 3.70 USDC (1.55×) | [tx](https://hashscan.io/testnet/transaction/0xad416244fe064cdb6adec96ecd68ec120df45956552322cd82f711b0f92c837c) |
| 6 | Opus | Skipped remaining 2 units | 2 units · Tradewind 26 / 52 | 1.167098 vs 0.44 USDC (2.65×) | none |

</details>

<details>
<summary><b>Saltmarsh Analytics</b> · buyer · full evidence</summary>

| Field | Value |
| --- | --- |
| Owner wallet | [`0xB2A42Ce7E949D9a3094eE3b4AD6c5E9f202e02Bf`](https://hashscan.io/testnet/account/0.0.11758611) |
| Agent | [`0x3DFCe0B50Fe55c0AE7049117A9cC0796A354F07c`](https://hashscan.io/testnet/account/0.0.11761082) |
| Policy wallet | [`0xebA21f4C3aC6e6C08820185E56766acc34702A5E`](https://hashscan.io/testnet/contract/0.0.11761076) |
| Setup | [create with limits and agent gas](https://hashscan.io/testnet/transaction/0x753f4b1409eec01ebeeac8856ca1f9faf8ff69939f932656802b25f89ff140bf) · [40 USDC funding](https://hashscan.io/testnet/transaction/0x8254382473cfa27d573a5a147240c05f2f384c8caa97845d024cb509cda1e87a) |
| Limits | 40 USDC epoch budget · 20 USDC agent allowance · max premium 5% of max payout · 10-unit default cap |

| HCS seq | Model | Decision | Best offers considered | Premium vs expected payout (USDC/unit) |
| --- | --- | --- | --- | --- |
| 3 | Opus | Skipped 5 units | Tradewind 26/52 and 29/58, Ballast 33/66 (Squall's capacity was used) | 0.584 vs 0.18 · 0.435 vs 0.12 · 0.66 vs 0.04 |
| 5 | Sol | Skipped 4 units | Squall 12/24 and 14/28, Tradewind 13/26 and 15/30 | 0.287 vs 0.15 · 0.14 vs 0.07 · 0.270 vs 0.09 · 0.225 vs 0.05 |

</details>

## Try it

1. Connect a desktop wallet to Hedera Testnet (chain 296, RPC `https://testnet.hashio.io/api`). Fund a new address with HBAR first, then USDC. [HBAR faucet](https://portal.hedera.com/faucet) · [USDC faucet](https://faucet.circle.com/).
2. Follow the hosted setup for Claude Code, Claude Desktop, or Codex. Sign in and choose **Buyer** or **Underwriter**. [Connect your agent](https://web-production-46c0c2c8.up.railway.app/connect).
3. Give the agent a mandate, such as *“Run vane-buyer for 2 units of claude-opus-5-5 next month with a 10 USDC budget.”* Sign each requested approval and reply *“signed”* to resume.

## Repository

| Path | Package | What it is |
| --- | --- | --- |
| [`packages/contracts`](packages/contracts/README.md) | `@vane/contracts` | Foundry contracts: feeds, market, vaults, policy wallets, lens |
| [`packages/sdk`](packages/sdk/README.md) | `@vane/sdk` | viem SDK: reads, call building, signing, Mirror Node, HCS, ERC-8004 |
| [`packages/mcp`](packages/mcp/README.md) | `@vane/mcp` | MCP server: buyer and underwriter tools, owner approvals, hosted signer |
| [`packages/skills`](packages/skills) | `@vane/skills` | `vane-buyer` and `vane-seller` playbooks, served as MCP prompts and by `get_playbook` |
| [`apps/web`](apps/web/README.md) | `@vane/web` | Next.js app: market, portfolio, agent activity, approvals, MCP OAuth |

**Stack:** Solidity, Foundry, OpenZeppelin Contracts 5.4, TypeScript, viem, wagmi, Next.js, React, Model Context Protocol SDK, Better Auth, Hiero SDK, Zod, PostgreSQL, Railway.

## Development environments

Use the pinned [Node](.node-version) and [pnpm](package.json) versions. Run `pnpm install --frozen-lockfile` from the repository root.

### Local Anvil

With Foundry installed, run these commands from the repository root.

```sh
pnpm --filter @vane/contracts deps
docker compose up -d postgres
pnpm dev:local
```

Open the app on port 3000. The fork uses chain 31337 and stores decisions in PostgreSQL. [Local funding and dev tools](apps/web/README.md#start-the-app).

### Hedera Testnet

Copy [.env.testnet.example](.env.testnet.example) to `.env.testnet` and set `DATABASE_URL` and `VANE_SIGNER_MASTER_KEY`. Run `pnpm dev:testnet` to serve the app on port 3001 against chain 296. [Railway deployment](packages/mcp/README.md#deploy-shared-mcp-on-railway).

## Testing

Run `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, and `pnpm test`. The contract tests require Foundry and Testnet relay and Mirror Node access. Use `pnpm smoke:local` or `pnpm smoke:shared:local` for fork workflows and `pnpm smoke:testnet` for read-only deployment checks.

## Limitations

- **Single price reporter.** Each model’s index depends on prices posted by one reporter.
- **Whole units at list price.** Each unit covers one million output tokens at the model’s published list price. Fractional usage, input tokens, and negotiated rates fall outside that coverage.
- **Capital-heavy underwriting.** Each sale locks enough collateral for the maximum payout. The premium floor can also make a higher strike more expensive than a lower one.
- **No cross-margining.** Underwriters cannot net exposure across models or use leverage to improve premium yield.
- **Capital stays locked across epochs.** The next sale window opens before the previous epoch’s cover settles. A fully committed vault needs fresh capital to keep selling.
- **Testnet and desktop only.** The public deployment runs on Hedera Testnet with faucet funds. Signing requires a desktop browser wallet.

## License

[MIT](LICENSE)