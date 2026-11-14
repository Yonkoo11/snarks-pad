# Superteam Earn sidetrack: Best use of Meteora's Dynamic Bonding Curve

Status: drafted 2026-10-08 (not filed). Deadline 2026-10-13 06:59 UTC. Listing: https://superteam.fun/earn/listing/meteora-dbc (OPEN, prizes 10,000 / 5,000 / 3,000 / 1,500 / 500 USDC, read from the listing API on 2026-10-08). This is a separate form from the Colosseum entry. It asks whether the project was also submitted to Colosseum, and the two Colosseum links are optional. Anything marked [owner] is yours. Every claim was checked against the code on 2026-10-08 (see the last section).

## Project name
SNARKS pad

## Project description
SNARKS pad is a launchpad on Meteora's Dynamic Bonding Curve where every coin is paired with ZEC on Solana and holders are paid in ZEC every round, shielded in their own Zcash wallet if they opt in.

Meteora is the whole trading layer, not a logo on the page. Every coin is a DBC pool quoted in ZEC; the config's fee scheduler is the launch window; the fee claimer in every config is the pad's Squads vault; graduation migrates to DAMM v2 with the liquidity permanently locked, and the keeper then claims the position fee from that DAMM v2 pool instead of the curve. The whole flow (create pool with the first buy, trade through the window, fill the curve, migrate, claim the curve fee and then the DAMM v2 position fee) runs in the test suite against the real Meteora programs on a local validator. The reason it exists beyond the current meta is the payout rail: the fees go to holders as ZEC, and to a shielded Zcash wallet for anyone who opts in, which a SOL-paired launchpad does not do.

The DBC is used with ZEC as the quote token, the NEAR-bridged Solana ZEC mint, instead of SOL. Each fee tier is one permanent DBC config whose numbers were reviewed before it was created, and the API publishes the menu. The config's fee scheduler is a five-second launch window: a trade in the first second pays 99%, and the fee falls in five equal one-second steps to the tier's fee. The launcher's own first buy inside the launch transaction pays the tier fee, so a bot that buys in the launch block pays the cliff and holders get their usual share of it. The fee claimer of every config is a 2-of-3 Squads vault, which keeps the pad's share of fees away from any single key. Graduation migrates to DAMM v2 with all liquidity permanently locked and the pool fee kept at the coin's tier. On the tiers above 1% a launcher can hand the creator's fee share to a named wallet in the launch transaction; the pad refuses that on the 1% tier, where there is no creator share to hand over. Every launch carries a fixed common signer so trading terminals can attribute it to the pad. That was set up with Meteora's DBC lead on 2026-10-08.

The fees then go to holders. A keeper claims each coin's fees from its DBC pool, or from its DAMM v2 position after graduation, every 48 hours through the Squads vault. It samples holders six times per round at random moments, so a wallet that buys just before the payout earns nothing for that round. It pays holders their share as Solana ZEC, and once a week it swaps the opted-in holders' share through NEAR's 1Click into the pad's Zcash treasury and pays them in one shielded Orchard transaction. Opted-in money never falls back to the public rail. A refused or refunded swap carries to the next shielded round.

snarks.fun is live on mainnet. Two rounds have run. Round 1 (2026-10-07): two Squads claims approved by the owner, one 1Click swap, one shielded batch to the two wallets that had opted in. Round 2 (2026-10-12): 47 holder wallets paid Solana ZEC in six batches, most of them not the team's. Every round is listed on the Treasury page. Six coins have launched, four by other wallets, and $SNARKS filled its curve and moved to DAMM v2. test.snarks.fun is the same product on devnet with free test money, where a judge can launch and trade a coin in a minute. Signing follows the order Jupiter Studio documents, wallet first and then the engine adds the coin's signature and the pad's signer, so Phantom shows no warning.

The engineering can be checked. The engine is TypeScript on Bun. Its tests run against a local validator carrying the real Meteora DBC and DAMM v2 programs and the Squads program. Review rounds S2 to S6 are in the audit folder with their fix reviews. A launch costs the creator 0.0116 SOL in rent and fees, measured on 2026-10-08. A trade build costs 9 RPC calls, and the per-route counts are in the repository so anyone building on the API knows what it does.

For terminal and tooling builders, the API publishes each coin's live fee by second of the launch window, the tier menu with who gets what of each fee, every round's payouts with transaction ids, and the pad's common signer. None of it needs a key; the route reference is docs/API.md in the repository.

Against the listing's judging criteria, honestly: Meteora depth, the DBC is the whole trading layer and DAMM v2 is the graduation layer, both exercised in the test suite against the real programs (DLMM is not used; nothing here is decoration). Technical execution, tests against the real programs, internal review rounds, crash-safe claim, swap and payout state machines, measured costs and caps. Originality, a ZEC-quoted pair type with a payout rail that lands in a shielded Zcash wallet, which no SOL-paired pad does, and which outlives the meme-stock meta because any coin that pays holders in an asset with a private destination chain can use the same rail. Impact, a new pair setup on the same liquidity layer and a reusable payout engine. Traction, live on mainnet with two rounds paid, four of six coins launched by other wallets, 47 holder wallets paid on 2026-10-12. The amounts are small (about 0.031 ZEC paid as Solana ZEC and about 0.0018 ZEC shielded so far).

## Project GitHub link
https://github.com/Yonkoo11/snarks-pad

## Project website
https://snarks.fun (mainnet) and https://test.snarks.fun (devnet, free test money)

## Project X link
https://x.com/snarkspad

## Pitch deck or Loom/video presentation
[owner] Pitch video link (Loom). Deck: submission/SNARKS-pad-pitch.pdf.

## Submitted to Colosseum?
Yes, the Zcash track. SNARKS pad is the Colosseum entry. Project link: [owner] the public project page after you submit (https://colosseum.com/arena/projects/snarks-pad).

## Honest limits
Two mainnet rounds so far; the first paid the team's own wallets, the second paid 47 holder wallets Solana ZEC. Six opted in to shielded delivery. Payout amounts are small. No terminal lists the pad yet. The reviews were run by the team with tooling, not by an outside auditor.

## Checks behind the claims (internal, do not paste)
Window and first buy: engine/src/dbc/reviewed.ts REVIEWED_WINDOW (startBps 9900, periods 5, periodSeconds 1) and firstSwapWithMinFee; ai/api-contract.md "The window". Tiers and creator share: reviewed.ts REVIEWED_TIERS (1% tier creatorFeePercentage 0; 2% and 4% tiers 50 and 75), creator_wallet_no_share in engine/src/api.ts. Locked LP: reviewed.ts partnerLockedLpPercentage + creatorLockedLpPercentage = 100 on each tier. Samples: api-contract.md (six per two-day window). Jupiter Studio order: engine/src/dbc/cosign.ts header. Validator programs: engine/test/helpers/validator-up.ts. Launch cost and RPC counts: ai/PRODUCT-BRIEF.md measured section (2026-10-08). X handle: web/src/lib/socials.ts.
