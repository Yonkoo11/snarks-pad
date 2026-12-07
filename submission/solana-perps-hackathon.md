# Snarks: hedge your ZEC rewards (Solana Perps and Prediction Markets hackathon)

Closes Tue 2026-12-08 4pm ET. Owner submits. Every number below came from a run on 2026-12-05/06; re-run before filing.

## Entry text (paste)

**Live (devnet instance of the app, no wallet install needed):** https://test.snarks.fun, open any coin, Rewards tab. snarks.fun (mainnet) does not carry the practice market: it is devnet money and the mainnet build refuses devnet code on purpose.

**One line:** Snarks pays coin holders in ZEC. ZEC fell 15.6% in a day this week, so we added the two ways to lock in what a payout is worth, priced from live Phoenix data: a perp short, and a prediction market.

**The user and the problem.** A holder of a Snarks coin is paid in ZEC every payout round. Between a round being announced and the holder selling, the dollar value of that payout moves. Over the 28 real mainnet rounds Phoenix's candles cover, ZEC's price moved by 6.7% (standard deviation) over the 24 hours before a round, and by as much as -11.9% and +12.1%.

**What it does (Rewards tab of any coin page, test.snarks.fun).**
1. *Lock in what your rewards are worth.* Reads Phoenix's public order book and funding. For an amount of ZEC it shows the price you would actually sell at (walking the book, not the mid), the taker fee, the funding per day, and how far ZEC must rise before a 1x/2x/3x short is closed out. Read-only: nothing is sent, no wallet needed.
2. *Or bet on where ZEC lands.* A real pm-AMM market on Solana devnet, "ZEC at or above $760 by 14 Dec 2026 23:58 UTC", with live odds and exact quotes from the pm-AMM curve. Buying NO pays if ZEC falls: no margin, no liquidation, loss capped at what you pay. A visitor presses one button; a throwaway browser wallet is created and funded with practice money, then they bet.

**Why a hedge, with evidence.** `ops/hedge-backtest.cjs` replays a 1x short against the 28 real Snarks payout rounds, opened 24 hours before each round, on Phoenix's own hourly candles (payout valued at the oracle price, the short settled on the mark price, taker fee on open and close, funding at Phoenix's published rate). Payout value spread (stdev) 6.7% unhedged, 0.08% with the short; worst round -11.93% unhedged, -0.16% hedged. Not modelled: slippage on large sizes, the real funding path, liquidation. The panel shows the live versions of those three.

**What we got wrong and fixed on the way (so you can trust the numbers).** Phoenix reports funding in percent; our first version read it as a fraction and showed funding 100x too high (about 3% a day instead of 0.03%). Caught by checking the 8-hour rate against the docs' zero-premium rate and the annualized rate; now covered by a test.

**How each sponsor is used (only where it does real work).**
- *Phoenix:* live order book, stats, funding and 168 hourly candles drive the quote and the backtest; the prediction market is resolved from Phoenix's ZEC oracle price (`ops/zec-market.cjs resolve`).
- *PREDICT pm-AMM:* the prediction lane is a pm-AMM market, quoted client-side with the program's own curve maths and traded with `@pm-amm/sdk`. We also wrote the missing piece the pm-AMM kit lists as open work: a resolver that reads an oracle price and resolves the market. Market `GxfDGqxb4tsYQwmP6nDtyAs2peDwciytHE3ggZfskWZX`. Resolution is by the market creator (Snarks), stated in the panel; this is a devnet practice market, no real funds.
- *Helius:* the practice panel's devnet RPC. Our relay proxies an allowlist of calls to Helius so the key never reaches the browser.
- *Solflare, World, OrbitFlare:* not integrated; we do not claim them.

**Built during the hackathon vs. existing.** Existing before: the Snarks launchpad itself (coins on Meteora, ZEC payout rounds, shielded payouts). Built this week (commits 2026-12-04 to 12-06): the hedge panel, the pm-AMM practice market panel, the market create/resolve script, the gas and practice-money relay with its RPC proxy, the polling transaction confirmation, and the backtest.

**Why Solana.** Payout rounds, the coins and the prediction market all settle on Solana; the hedge uses Solana-native Phoenix and pm-AMM so a holder never leaves the wallet they were paid in.

**Honest limits.** Devnet practice money only. The prediction market is resolved by us, from Phoenix's price; a later version should use a decentralised oracle. A binary bet is lumpy, not a perfect hedge. The perp quote is an estimate; Phoenix decides closes and funding changes hourly. The market ends 14 Dec, after judging, so judges see live odds and a real bet, not the resolution; the resolver was exercised end to end on a 6-minute market (resolved YES from Phoenix's $951.71 oracle price).

## Verify it yourself (each output produced by a run on 2026-12-05/06)

```bash
cd web && bun test                         # 364 pass, 0 fail
cd ../engine && bun test test/pmamm-gas-policy.test.ts   # 14 pass, 0 fail
cd .. && node ops/hedge-backtest.cjs 24 | tail -1
# {"hours":24,"rounds":28,"unhedgedStdev":6.7,"worstMove":"-11.93%","bestMove":"+12.10%","hedgedMean":"-0.02%","hedgedWorst":"-0.16%","hedgedBest":"+0.18%","hedgedStdev":0.083}
curl -s https://perp-api.phoenix.trade/v1/market/ZEC/stats/latest   # eight_hour_funding_rate ~0.0101 (percent)
```
Round count and figures drift as the candle window rolls; the shape (spread 6-8% to under 0.1%) is the claim.
A real buy through the app's own code on a fresh wallet: devnet tx `58PkGSnPsX2vj1ZpocU5ifz7K26cRL47kjLNMkgbqcCAU5RzuiJvJvjweEMPH7xJ5y456Vr6u7Fp8RJXV4TK9sxd`, finalized, no error.
