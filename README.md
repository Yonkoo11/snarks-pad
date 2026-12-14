<div align="center">

# SNARKS pad

[![CI](https://github.com/Yonkoo11/snarks-pad/actions/workflows/ci.yml/badge.svg)](https://github.com/Yonkoo11/snarks-pad/actions/workflows/ci.yml)
![engine fast lane](https://img.shields.io/badge/engine%20fast%20lane-1196%20pass%2C%200%20fail%2C%202026--12--14-3fb950)
![web tests](https://img.shields.io/badge/web%20tests-370%20pass%2C%202026--12--14-3fb950)
![mainnet rounds](https://img.shields.io/badge/mainnet%20rounds-34%20paid%2C%20last%202026--12--09-3fb950)
[![live](https://img.shields.io/badge/live-snarks.fun-3fb950)](https://snarks.fun)

### Coins on Meteora that pay their holders in ZEC, shielded if you opt in.

**A Solana launchpad on Meteora's Dynamic Bonding Curve where every coin is quoted in ZEC. Each trade pays a 1% fee; a quarter of it goes to the coin's holders, in payout rounds, as Solana ZEC, or as native ZEC in their own shielded Zcash wallet if they opt in once. 26 mainnet rounds have paid 4.194 ZEC in 3,452 payments, 0.4634 ZEC of it shielded in 12 batches (the Payouts page, 2026-11-12).**

<img src="assets/readme/home-1440.png" alt="The SNARKS pad home page on mainnet: ZEC paid to holders so far, the pot for the next round, the latest round and the live trades" width="100%">

**[ Live ↗ ](https://snarks.fun)** · **[ Test site, free test money ↗ ](https://test.snarks.fun)** · **[ Verify it yourself ↗ ](#verify-it-yourself-in-90-seconds)** · **[ Payouts page ↗ ](https://snarks.fun/#/treasury)** · **[ API ↗ ](docs/API.md)**

Built for the Colosseum Crypto World's Fair (Zcash track) and the Superteam Meteora DBC sidetrack.

**Long Tail (CoinGecko API x Superteam):** every coin page has a Market check. It puts CoinGecko's pool data next to the price the pad reads from the chain, and lists the other pools that trade the same mint. [How it works and how to verify it ↗](#market-check-and-second-opinion-long-tail-coingecko-api-x-superteam-2026-12)

<img src="assets/readme/market-check-1440-light.png" alt="The Market check on the SNARKS coin page, captured 2026-12-10: the pad pool with liquidity and 24h volume, CoinGecko's price against the pad's chain read, and three other pools whose price sits 1.5x to 12.6x from the pad pool on that day (14.5x on 2026-12-13)" width="70%">

</div>

---

## The product

*Real captures of snarks.fun on mainnet, 2026-11-12, light theme. They are rebuilt by `node scripts/readme-images.cjs`.*

| The $SNARKS coin page: fee tier, mint, buy and sell | The payouts page: totals, the latest shielded batch, where each trade's fee goes |
|---|---|
| <img src="assets/readme/coin-1440.png" alt="The $SNARKS coin page at 1440 px with its buy box" width="100%"> | <img src="assets/readme/payouts-1440.png" alt="The payouts page at 1440 px with the latest shielded batch" width="100%"> |

| The launch page: what a coin costs and what it pays, from a Solana wallet or a Zcash wallet | The shielded opt-in page at phone width |
|---|---|
| <img src="assets/readme/launch-1440.png" alt="The launch page at 1440 px with the fee preview card" width="100%"> | <img src="assets/readme/shielded-390.png" alt="The shielded opt-in page at 390 px" width="320"> |

---

## Table of contents

- [The problem](#the-problem)
- [What SNARKS pad is](#what-snarks-pad-is)
- [Verify it yourself](#verify-it-yourself-in-90-seconds)
- [What's real, and what we deliberately did not claim](#whats-real-and-what-we-deliberately-did-not-claim)
- [Hedge your ZEC rewards](#hedge-your-zec-rewards-solana-perps-and-prediction-markets-hackathon-2026-12)
- [Architecture](#architecture)
- [How it works](#how-it-works)
- [What it costs and how it behaves under load](#what-it-costs-and-how-it-behaves-under-load)
- [Tech stack](#tech-stack)
- [Project layout](#project-layout)
- [Run it locally](#run-it-locally)
- [Tests and CI](#tests-and-ci)
- [Security review](#security-review)
- [License](#license)

---

## The problem

- **ZEC rewards from memecoins stay on Solana.** ZEC-paired memecoins already pay holder rewards in ZEC on Solana (ZCAT alone reported more than 2,320 ZEC paid out by September 2026), and it stays in Solana wallets unless the holder bridges it out.
- **The way out is manual.** A holder who wants shielded ZEC does a bridge swap by hand after every payout, and each swap pays the bridge's withdraw fee (32,000 zats, measured 2026-09-27), which is larger than many small rewards.
- **Nothing delivers the rewards shielded for them.** Every other holder bridges by hand or trusts a custodian.

---

## What SNARKS pad is

A launchpad and a payout engine. The loop:

<div align="center">

**`LAUNCH → TRADE → CLAIM FEES → SWAP TO NATIVE ZEC → PAY HOLDERS`**

</div>

1. **Launch.** A creator launches a coin on Meteora DBC quoted in Solana ZEC. The fee tier, name and image are fixed at launch. The config's fee scheduler is a five-second launch window (99% in the first second, falling to the tier fee), and every launch carries the pad's common signer so trading terminals can attribute it.
2. **Trade.** Buys and sells on the bonding curve pay the tier fee in ZEC: 20% to Meteora, the rest claimed by the pad and split so holders get 25% of the whole fee (policy since 2026-10-31; 12.5/87.5 from 2026-10-12, 75/25 before). On the 1% tier a trade pays holders 0.25%, the creator 0.20% and the team 0.35%; the full table for every level is under Fee split. At graduation the pool migrates to DAMM v2 with all liquidity permanently locked.
3. **Claim.** Once per round (the keeper is set to run every 24 hours, the code default is 48; the 44 rounds so far (2026-12-13) were started by hand, one to several days apart) the keeper samples holders six times at random moments, then claims each coin's fees through a 2-of-3 Squads vault (the DAMM v2 position fee after graduation).
4. **Swap.** Once a week the opted-in holders' share is swapped from Solana ZEC to native ZEC through NEAR's 1Click bridge into the pad's Zcash treasury. A refused or refunded swap carries the share to the next shielded round; it never falls back to the public rail.
5. **Pay.** Holders who did not opt in get Solana ZEC every round. Opted-in holders get one Orchard transaction a week from the treasury, up to 350 recipients a transaction. The public sees that a batch was paid, not which address got what.

---

## Verify it yourself in 90 seconds

No wallet, no key and no chain are needed for the first four lines; the test suite needs Bun. Every expected result below was produced by a run on 2026-11-12 (coin count re-read 2026-11-13) before it was written here.

```bash
# 1. The mainnet instance: payouts running, the last round recorded
curl -s https://snarks.fun/api/treasury | jq -c '{lastEpochAt, paused, zcashNetwork}'
# → {"lastEpochAt":"2026-11-10T21:32:35.330Z","paused":false,"zcashNetwork":"main"}

# 2. What has been paid so far, in zats (1 ZEC = 100,000,000 zats)
curl -s https://snarks.fun/api/stats | jq -c '{coins, graduated, optIns, paidSolanaZats, paidShieldedZats}'
# → {"coins":41,"graduated":2,"optIns":38,"paidSolanaZats":"373067574","paidShieldedZats":"46338579"}
#   373,067,574 + 46,338,579 = 419,406,153 zats = 4.194 ZEC, the figure on the Payouts page

# 3. Every round, each with its transactions
curl -s https://snarks.fun/api/epochs | jq '.epochs | length'
# → 26

# 4. The fee tiers and the common launch signer the terminals attribute launches to
curl -s https://snarks.fun/api/tiers | jq -c '{tiers: (.tiers|length), launchpadSigner, quoteMint}'
# → {"tiers":5,"launchpadSigner":"GQgxCQnzCJQKYP8m5FyyGDVe33ysBmJWvghoVFBFDfmX","quoteMint":"A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS"}

# 5. A shielded batch from this engine on Zcash mainnet (two outputs, 2026-10-01)
open https://mainnet.zcashexplorer.app/transactions/63a85230d6cef5a5465b3d9a34327de89f8c63c47a5a6b8e01e31004ca7d961c
# → height 3,502,208

# 6. The fast test lane (no chain)
git clone https://github.com/Yonkoo11/snarks-pad && cd snarks-pad/engine && bun install && bun run test:fast
# → 1196 pass, 0 fail, 15 skipped (need files the public repo leaves out), 111 files (2026-12-14)
```

What this proves: the mainnet instance is running rounds, the ledger adds up to the figure on the site, the tiers and the signer are live, the shielded batch rail has paid real outputs on Zcash mainnet, and most of the money-path tests pass without a chain. What it does not prove: that every holder paid is independent of the team (the ledger does not separate team-owned wallets), or that the full chain lane passes today (last run 2026-10-07, see below).

---


## What's real, and what we deliberately did not claim

| Capability | Status |
|---|---|
| **Engine fast lane** | 1196 pass, 0 fail, 15 skipped because they read internal review files or a wallet tool the public repo does not carry, 111 files (2026-12-14, fresh clone, same run as CI). Two failures found on 2026-11-12 were fixed at the cause: with no config recorded, a new launch's creator share fell back to the old 1% setup (none) instead of the tier's spec (20% of the fee); and one test assumed an empty pad while earlier files left carried shares in the shared test database, so it now starts by clearing them (a precondition added, the assertions are unchanged). |
| **Engine full chain lane** | 1,450 pass, 0 fail, 131 files against a local validator with the real Meteora DBC, DAMM v2 and Squads programs and a Zcash regtest node, on 2026-10-07. Not re-run since; the engine has changed since then. |
| **Type checks** | Engine `typecheck`: 0 errors. Web `check`: 0 errors, 0 warnings (test files are left to `bun test`, which the type checker has no types for). Web tests: 370 pass, 0 fail, 43 files; web check 0 errors (2026-12-14). |
| **Mainnet payouts** | Real. 44 rounds, 4.5698 ZEC in 4,975 payments (the Stats page, 2026-12-13); the latest round (2026-12-09) paid 79 Solana wallets and 4 shielded addresses. Every round lists its transactions on the Payouts page. |
| **The shielded batch rail on Zcash mainnet** | Real. First batch of two outputs (tx 63a85230…, height 3,502,208) and the engine's own bridge swap (tx d826f2d9…, height 3,502,669). Batches of 20, 100 and 625 recipients measured on regtest; the engine caps a transaction at 350. |
| **Graduation** | Real on mainnet: $SNARKS filled its curve on 2026-10-11 and moved to its DAMM v2 pool; 2 of 42 coins have graduated. |
| **Launching from a Zcash wallet** | Live on the launch page (the "From a Zcash wallet" tab); $PROOF was launched that way on 2026-11-11. |
| **Load** | Measured on the test site, 2026-10-08, not repeated: 400 reads at concurrency 25, all 200, p50 1.1 s, p95 2.6 s. |
| Public coins on mainnet | Yes: 41 (40 on 2026-11-12), since 2026-10-11, launched by the team and by other wallets. |
| Holders paid independent of the team | Not separated. The ledger and the Payouts page do not mark which paid wallets belong to the team. |
| Trading-terminal listing | Not yet. The common launch signer is live; listings follow traction. |
| Outside security audit | Not claimed. Five internal review rounds with static analysis and manual passes are summarised in [SECURITY.md](SECURITY.md). |
| Continuous integration | Set up in `.github/workflows/ci.yml` (engine typecheck and fast lane, web check, tests and build). No hosted run has passed yet: 5 of 5 failed (the latest, 2026-12-12: a dev-only screenshot script in the engine type check, an unused suppression comment in the web type check). Both causes were fixed on 2026-12-13 and the same steps were replayed from a fresh clone; the next push shows whether the hosted run agrees. |
| Demo video | Not made yet. The stills above are real captures of the live site. |
| "Anonymous" | Not claimed, anywhere. The site says what is hidden (receiving addresses, per-holder amounts) and what is not (Solana balances, the batch and its total). |

---

## Hedge your ZEC rewards (Solana Perps and Prediction Markets hackathon, 2026-12)

A coin page's Rewards tab now has two ways to lock in what a payout is worth. Live on the devnet instance: https://test.snarks.fun (open any coin, Rewards tab).

- **Perp short on Phoenix.** Read-only quote from Phoenix's public order book: the price you would really sell at, taker fee, funding per day, and how far ZEC must rise before a 1x/2x/3x short closes out. Nothing is sent.
- **Prediction market on pm-AMM.** "ZEC at or above $760 by 2026-12-14 23:58 UTC", a real pm-AMM market on Solana devnet. One button creates a throwaway browser wallet with practice money; buying NO pays if ZEC falls. Resolved by us from Phoenix's ZEC oracle price (`ops/zec-market.cjs resolve`).

Verify it yourself (each output came from a run on 2026-12-05/06):

```bash
node ops/hedge-backtest.cjs 24 | tail -1
# {"hours":24,"rounds":28,"unhedgedStdev":6.7,"worstMove":"-11.93%","bestMove":"+12.10%","hedgedMean":"-0.02%","hedgedWorst":"-0.16%","hedgedBest":"+0.18%","hedgedStdev":0.083}
cd web && bun test                                        # 364 pass, 0 fail
cd ../engine && bun test test/pmamm-gas-policy.test.ts    # 14 pass, 0 fail
```

| Claim | Status |
| --- | --- |
| A real buy through the live site on a fresh wallet | Done: devnet tx `4TLZnaxVZfnsZRaT4EeDZ2Vioy4GAkWamQD9pQvHP2RnatM71vewKWnmcmW3UGaZDHjZCm8DTqc1sKJkKimCaCDg`, finalized |
| Backtest: 1x short vs 28 real payout rounds, 24h | Payout-value spread 6.7% to 0.08%; fees and funding included; slippage, real funding path and liquidation not modelled |
| Market resolves from an oracle | Exercised end to end on a 6-minute market; the $760 market ends 14 Dec, after judging |
| Real funds | None: devnet practice money only; the market is resolved by Snarks, so the result is trusted, not trustless |
| Phone layout, Solflare | Not tested |
| Mainnet (snarks.fun) | Does not carry the practice market on purpose; the mainnet build refuses devnet code |

The panel code is `web/src/components/HedgePanel.svelte` and `PredictPanel.svelte`; the helper that sends one-time devnet gas and practice dollars and proxies the RPC (key stays server-side) is `engine/scripts/pmamm-gas-relay.ts`, installed by `ops/pmamm-relay-install.sh`.

## Market check and Second opinion (Long Tail, CoinGecko API x Superteam, 2026-12)

Every coin page on https://snarks.fun now has two cards built on the CoinGecko API, plus dollar columns on the payout CSV.

- **Market check.** CoinGecko's on-chain read of the coin's pools next to the price this pad reads from the chain, how far they differ, and every look-alike pool that trades the same mint, each with its gap from the real pool. A Meteora coin changes pool address at graduation, so look-alikes are the real way a buyer ends up in the wrong pool.
- **Market check board at `/market`.** One table for every coin on the pad: CoinGecko's pool price, liquidity, 24h volume and trades, and the gap to the pad's own read, sortable. Coins CoinGecko has not indexed show as such, never as zero. One cached call (`GET /api/coins/market-board`, 15 minute cache, 4 reads at a time), so at most 42 coin reads per 15 minutes (168 an hour) however many people open the page, inside the 250 an hour cap.
- **Who bought first.** How many wallets bought in the first 2 and 60 seconds, and what share of the first minute they took, from the pad's own trade log.
- **Second opinion.** [TrueChart](https://truechartdex.com) checks the same mint: mint and freeze authority, top holders, price impact of a 0.5 SOL buy, clusters. TrueChart also reads CoinGecko, so the card shows the holder count from the chain and from CoinGecko side by side.
- **Ticker warning on the launch form.** Typing a ticker CoinGecko already lists shows the coin and a link. A warning only; it never blocks a launch and says nothing if the check fails.
- **Payout CSV in dollars.** Each round's ZEC amounts priced with CoinGecko's ZEC history for that hour.

How the CoinGecko API is used: pro API (`pro-api.coingecko.com`, header `x-cg-pro-api-key`), the on-chain pools endpoint for Solana (pool list, price, liquidity, 24h volume, trades, traders), `/search` for the launch form's ticker warning, and ZEC price history for the CSV. Code: `engine/src/market/coingecko.ts`. Credit shown on the card: "Data by Coingecko API", linked to coingecko.com/en/api. The key is shared with TrueChart (500k calls a month), so the pad caches each coin for 5 minutes and stops at 250 calls an hour (`COINGECKO_MAX_PER_HOUR`).

How Solana is used: coins launch on Meteora's Dynamic Bonding Curve and graduate to DAMM v2; fees are claimed to a Squads vault; the Market check reads the DAMM v2 pool CoinGecko lists and compares it with the pool address the pad stores.

Config (names only, values stay on the server; templates in `engine/.env.example` and `web/.env.example`): `COINGECKO_API_KEY`, optional `COINGECKO_MAX_PER_HOUR` (default 250), optional `TRUECHART_URL` (default https://truechartdex.com).

**What is new for Long Tail (built 10 to 14 Dec 2026, `git log --since='2026-12-10 00:00'`) and what is not.** The pad itself predates the hackathon: launch on Meteora, holder payouts and shielded ZEC delivery were already live on snarks.fun before 1 Dec, and are not part of this entry. New, all from the CoinGecko API or built to check it: the Market check card and `/api/coins/{mint}/market`, the `/market` board and `/api/coins/market-board`, the ticker warning on the launch form and `/api/ticker-check`, the dollar columns on the rounds CSV, the 5 minute cache and 250 an hour cap, the Second opinion card (TrueChart) and `/api/coins/{mint}/truechart`, the Who bought first card and its route, and the developers page and llms.txt entries for these routes. The Dec 5 to 7 hedge and practice-market work belongs to a different hackathon and is not submitted here.

![Market check on a coin page, 1440 px, light](assets/readme/market-check-1440-light.png)
![Market check on a coin page, 390 px, dark](assets/readme/market-check-390-dark.png)

Verify it yourself (outputs from runs on 2026-12-10, test count re-run 2026-12-13 from a fresh clone):

```bash
curl -s https://snarks.fun/api/coins/ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ/market | head -c 300
# {"asOf":"2026-12-10T15:34:31.316Z","attribution":"Data by Coingecko API","pad":{"address":"DTTjGdeW1GFK3cvMngcHhUPimUoHbDospeb9MW7FMKki","dex":"meteora-damm-v2", ...
curl -s https://snarks.fun/api/coins/ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ/truechart | head -c 120
# {"asOf":"2026-12-10T15:34:34.532Z","verdict":"No flags","why":"","mintAuthoritySet":false,"freezeAuthoritySet":false, ...
cd engine && bun test test/market-*.test.ts test/epochs-csv.test.ts test/api-ticker-route.test.ts
# 84 pass, 0 fail (9 files, 2026-12-14)
```

| Claim | Status |
| --- | --- |
| Live on mainnet | Yes, snarks.fun, 2026-12-10; 60 simultaneous requests for one coin all returned 200 |
| CoinGecko covers every coin | No: 8 of 42 coins have no pool CoinGecko indexes (measured 2026-12-11, was 7 the day before); the card says so |
| Second opinion on every coin | No: it needs TrueChart's server; a failure hides the card and pauses 60 s. The devnet site never shows it |
| Price gap | Moves with the pool (-1.3% and -4.5% on the same coin the same day); read it live, not from this file |
| Bundling | 4 of the 35 coins with a first-trade record had 2 or more buyers in the first 2 s, all small test coins; the two graduated coins had none |
| Call budget | 250 an hour, 5 minute cache, tested; real monthly use not yet measured |

## Architecture

```mermaid
flowchart TB
  web[web/: Svelte site] -->|GET /api/coins, /api/tiers, POST /api/coins/launch-cosign| api[engine/src/api.ts]
  api --> db[(SQLite: engine/src/db.ts)]
  keeper[engine/src/epoch/engine.ts: one round about every 24 h] --> db
  keeper -->|dbc/claim.ts: claim via the Squads vault| dbc[Meteora DBC and DAMM v2 on Solana]
  keeper -->|epoch/snapshotFile.ts: six samples per round| dbc
  keeper -->|swap/near1click.ts: weekly, Solana ZEC to native ZEC| bridge[NEAR 1Click]
  bridge --> treasury[(Zcash treasury wallet: zcash-devtool)]
  keeper -->|zcash/devtool.ts payBatch: one Orchard tx, up to 350 outputs| treasury
  api -->|dbc/launch.ts, dbc/cosign.ts: build, co-sign with the coin key and the pad signer| dbc
```

The boundary between the site and the chain is `engine/src/api.ts`; between the keeper and Meteora, `engine/src/dbc/claim.ts`; between Solana and Zcash, `engine/src/swap/near1click.ts` and `engine/src/zcash/devtool.ts`.

---

## How it works

### Fee split

| Fee level | Meteora | Creator | Holders | Team | Holders' part of the pad's claim |
|---|---|---|---|---|---|
| 1% | 0.20% | 0.20% | 0.25% | 0.35% | 41.67% |
| 2% | 0.40% | 0.80% | 0.50% | 0.30% | 62.5% |
| 4% | 0.80% | 1.60% | 1.00% | 0.60% | 62.5% |
| 6% | 1.20% | 2.40% | 1.50% | 0.90% | 62.5% |
| 10% | 2.00% | 4.00% | 2.50% | 1.50% | 62.5% |

All figures are percent of the trade (of the whole fee: Meteora 20%; creator 20% on the 1% level and 40% above it; holders 25% on every level; team 35% on the 1% level and 15% above it). The holders' part of the pad's claim is 25% of the fee divided by what the pad claims after Meteora and the creator: 41.67% on the 1% level, 62.5% above it. On the 1% level the whole-number split gives holders 25.002% of the fee, never less than 25%. `web/test/fee-display.test.ts` checks this table against the engine's tier numbers.

Every level carries a creator share (the creator's wallet claims it from the pool, before the pad claims the rest), and a launcher may hand that share to a named wallet in the launch transaction. Coins launched on the first 1% setup (including $SNARKS) have no creator share and the API refuses a creator wallet on them; the creator's locked pool share at 1% stays 0.

### Launch window

Every coin's first five seconds cost more than the tier fee, written into the Meteora config:

| Second | Fee on the 1% tier |
|---|---|
| 0 | 99% |
| 1, 2, 3, 4 | 79.4%, 59.8%, 40.2%, 20.6% |
| 5 and after | 1%, for good |

The launcher's own first buy inside the launch transaction pays the tier fee. Anyone else's buy in the window pays the step, and holders get their usual share of it.

### Payout cadence

- Solana ZEC payouts about every 24 hours on the live instance (`roundEveryMs` 86,400,000 in `/api/treasury`); shielded payouts every 7 days, when the opted-in share covers the delivery reserve.
- Fees of a coin that nobody holds through a round are not claimed. Fees already held for such a coin wait 30 days, then a quarter goes to the team and the rest to the holders paid in that round.
- A refused or refunded swap carries the opted-in share to the next shielded round. The only way out of the shielded rail is the holder switching it off.

### Privacy and custody

- Hidden: which Zcash address a holder is paid to, and each holder's amount inside a batch. The published payout snapshot carries a count, a total and one salted commitment per shielded row.
- Not hidden: Solana wallets and balances, opt-in status, the existence and total of each batch, every transaction id.
- Custody: the pad's share of fees sits in a 2-of-3 Squads vault; the keeper can propose a claim and cannot execute one alone. The Zcash treasury's key material is an age-encrypted identity file, never an environment variable, and the `zcash-devtool` binary is pinned to a recorded checksum that is checked before it runs.

---

## What it costs and how it behaves under load

Measured on 2026-10-08 (local chain for the costs, the live test site for the load):

| Measure | Value |
|---|---|
| Launch cost to the creator | 0.0116 SOL (11,603,400 lamports) plus the first buy |
| RPC calls per route | launch build 9, confirm 3, trade build 9, quote 4, coin page 5, board with 62 coins 124 |
| Caps | 10 launch builds a minute per address, 100 a minute pad-wide, 60 chain reads a minute per address, 3,000 an hour pad-wide |
| 400 reads at concurrency 25 | all 200; p50 1,108 ms, p95 2,622 ms, max 4,203 ms |
| 30 launch builds at once | 20 refused by the per-address cap (429), 10 answered 503 while the devnet RPC recovered |

The measurement scripts are not in this repository; the numbers are the API's own counters and plain HTTP timing.

---

## Tech stack

- **Engine:** TypeScript on Bun, SQLite, Meteora DBC and DAMM v2 SDKs, Squads, NEAR 1Click API, `zcash-devtool` (pinned commit, checksum checked).
- **Site:** Svelte and Vite, no login, no cookies.
- **Chains:** Solana mainnet and devnet; Zcash mainnet (Orchard) and testnet; a local validator and a Zcash regtest stack for the tests.
- **Infrastructure:** Ubuntu, Caddy, one keeper and one API service per instance, encrypted off-box backups.

---

## Project layout

```
engine/                  # the keeper and the HTTP API (Bun)
  src/
    api.ts               # every route, the per-address and pad-wide caps
    api/                 # launch limits, trader routes, flood alerts
    dbc/                 # Meteora: configs, launch, co-sign, launch signer, trade, claim, migrate
    epoch/               # a round: samples, fee split, payouts, carry rules, orphan release
    swap/                # NEAR 1Click: quote, deposit, resume, loss cap
    zcash/               # zcash-devtool wrapper: wallet, batch payment, expired-tx detection
    db.ts                # SQLite schema and the crash-safe writes
  test/                  # 161 files; the fast lane runs without a chain
  scripts/               # local:up, seed, epoch, api, keeper, test-fast
web/                     # the Svelte site: market, coin, launch, shielded, payouts, profile
  src/routes/
  src/components/
ops/                     # provisioning, service units, payout preflight and postflight, instance update, backups (no instance data)
docs/API.md              # the public HTTP API
assets/readme/           # the stills above, written by scripts/readme-images.cjs
scripts/readme-images.cjs # captures the live site and frames each still
.github/                 # CI workflow, pull request and issue templates
.bun-version             # the Bun version CI and the team use
SECURITY.md              # what was reviewed, what was fixed, what is not covered
```

---

## Run it locally

```bash
cd engine
bun install

bun run local:up        # starts the local validator with the Meteora and Squads programs and the Zcash regtest stack
bun run seed            # creates the DBC config, launches test coins, simulates traders
bun run epoch           # runs one round: claim, swap (simulated), pay
bun run api &           # serves the API on :8787
curl -s http://localhost:8787/api/coins | jq '.coins | length'
```

The site runs with `cd web && bun install && bun run dev` against that API.

---

## Tests and CI

```bash
cd engine
bun run typecheck       # engine type check
bun run test:fast       # fast lane, no chain: 1196 pass, 0 fail, 15 skipped, 111 files (2026-12-14)
cd ../web
bun run check           # svelte-check and tsc
bun run test            # 370 pass, 0 fail, 43 files (2026-12-14)
```

The full chain lane (`bun run test` in `engine/` with `bun run local:up` running) adds every test that needs the validator or the regtest node: 1,450 pass, 0 fail, 131 files on 2026-10-07. It covers launch and co-sign, the launch window, claims through the vault, graduation and the DAMM v2 position fee, the holder samples, the swap state machine with refusals and refunds, batch payments and expired-transaction resend. Run one lane at a time; the lanes share a test database.

CI (`.github/workflows/ci.yml`) runs the engine type check and fast lane and the web check, tests and build on every pull request and every push to `main`, with read-only permissions and pinned actions. The chain lane is not in CI; it needs the local validator and the Zcash tools.

---

## Security review

Five internal review rounds between 2026-10-01 and 2026-10-07, each with static analysis and manual passes over the money paths, with every fix landing with a test. The summary, the fixes and what is not covered are in [SECURITY.md](SECURITY.md). This is not an outside audit.

---

## License

MIT. See [LICENSE](LICENSE).
