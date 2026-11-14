# SCRIPT: SNARKS pad demo (Colosseum Crypto World's Fair, technical demo)

Mode: demo-video, standalone (no forge artifacts). Written 2026-10-10 from the live product.
Sites: test site https://test.snarks.fun (Solana devnet, Zcash testnet, instance `snarks`) for the walkthrough;
https://snarks.fun (mainnet) for the close. Length target 2:00 to 2:30 (Colosseum: a demo of no more than three minutes).
Voice: the owner reads `video/RECORD-YOUR-VOICE.md`; until that file is in, the Gemini Kore guide voice.

## Hero flow
1. Open https://test.snarks.fun: the board, headline "Coins on Meteora that pay holders in ZEC, shielded if you opt in."   WOW-VERIFIED
2. Connect "Test wallet (this tab only)" from the wallet menu: the header shows 2UpX…PHso.   WOW-VERIFIED
3. Launch: name Paper Plane, ticker PLANE, a picture, first buy 0.5 ZEC, one signature: "$PLANE is live. Holders start earning ZEC from the next payout." then the coin page.   WOW-VERIFIED (launched 2026-10-10, mint 3u5iZL…pegB9i)
4. Buy 0.5 ZEC on the coin page: "Done. Signature 2HMR6F…", 70,496,308 PLANE, Meteora bonding curve 22.3% to graduation.   WOW-VERIFIED (three real devnet buys made this session)
5. Token info tab on the coin page: the on-chain facts with a Verify link each: trading fee 1% fixed at launch, launch window (first 5 seconds cost 99% so bots cannot buy up the launch), graduation once 6.67 ZEC raised, Meteora pool fee after graduation, no mint or freeze authority, liquidity after graduation locked for good, fee split holders 10% / team 70% / Meteora 20% (policy of 2026-10-12; fixed.mp4 recorded 2026-10-10 still shows 60/20/20 and must be re-recorded after the publish).   DEGRADED until re-recorded
6. Shielded page: paste a Zcash unified address, sign a message (no transaction, no fee): "Shielded delivery is on".   WOW-VERIFIED. The devnet round that followed (#37, 2026-10-10) is DEGRADED: it ran but paid no one (the swap is simulated on devnet and its shielded leg did not send: Zcash testnet moved to NU7 ahead of our devtool; ai/progress.md 2026-10-10 09:05), so the test Payouts page and the profile after it are not shown. The payout proof is mainnet round 1, steps 8 and 9.
7. Proof off the app: explorer.solana.com (devnet) for the PLANE mint shows Token-2022, supply 1,000,000,000, and "Dynamic Bonding Curve: Swap" in its history.   WOW-VERIFIED
8. The money shot on mainnet: https://snarks.fun/#/treasury, round 1 of 2026-10-07 on our own test coin: fees claimed (already ZEC), shielded share swapped to native ZEC, 181,268 zats sent to two of our opted-in wallets in one shielded Zcash transaction.   WOW-VERIFIED (API and explorer checked 2026-10-10)
9. Proof off the app: mainnet.zcashexplorer.app for tx 8a1c62d6…e3fb: Tx Type Shielded, block 3509544, public inputs/outputs 0/0, shielded inputs/outputs 0/0, Orchard actions 0 (a version 6 transaction the explorer does not decode), fee 0.00015 ZEC = 15,000 zats = 5,000 x (2 outputs + 1), the batch rate measured on regtest and on the 2026-10-01 mainnet batch (CLAUDE.md unknown 2).   WOW-VERIFIED
10. https://snarks.fun/#/shielded scrolled to its "Hidden from the public" / "Not hidden" list.   WOW-VERIFIED
11. End on the product in its final state: the mainnet Payouts round 1 row (PAID, 0.0018 ZEC to 2 shielded addresses, Zcash tx 8a1c62d6…f8e3fb), framed on the "Every payout round" section.   WOW-VERIFIED (close2-still.png)

Every step works on the live product. The devnet payout (step 6 note) is DEGRADED and is not shown as paid; the voice says nothing the screen does not show.

## Beats (what is said over what is seen)

| # | Clip | Seen | Said (summary) |
|---|---|---|---|
| 1 | market.mp4 | test site board, headline, coin cards | what it is, who for |
| 2 | connect.mp4 | wallet menu, test wallet picked, header shows the address | a wallet; test site, not real money |
| 3 | launch.mp4 | the launch form filled, sign, "$PLANE is live", coin page | form plus one signature; fee 1% on curve in ZEC, fixed at launch; live |
| 4 | buy.mp4 | 0.5 ZEC buy, "Done", curve progress | one signature; 70M PLANE; about a fifth to graduation |
| 5 | fixed.mp4 | coin page, Token info tab clicked, the fixed facts list and fee split | what's fixed on chain, each with a Verify link: in the launch window the fee starts at 99% and falls over 5 seconds; graduation at 6.67 ZEC; Meteora's pool after, liquidity locked for good. The 60/20/20 fee split is on screen, not spoken |
| 6 | shielded.mp4 | Zcash address pasted, sign, "Shielded delivery is on" | native ZEC to my own shielded wallet; no transaction, no fee |
| 7 (cut 2026-10-12, not in the video; the DBC swap is already on screen in step 4) | solana-proof.mp4 | Solana explorer, PLANE mint, Token-2022, DBC swaps | proof off the app |
| 8 | close.mp4 | mainnet Payouts page, round 1 | mainnet round 1, minimums lowered: fees claimed, swapped, paid in one shielded transaction |
| 9 | zcash-proof.mp4 | Zcash explorer, Tx Type Shielded, 0/0 public, block, size, fee | (the 'does not decode version six' line was cut 2026-10-12 for length) it shows the block, the size and the fee, 15,000 zats, the two-output batch rate |
| 10 | hidden.mp4 | mainnet Shielded page, "Hidden from the public" and "Not hidden" lists | what is public, what is hidden, read off the page |
| 11 | close2.mp4 | mainnet Payouts, round 1 row framed, PAID | round one on mainnet, paid; close line |

Wow moment: beat 6 ("Shielded delivery is on") lands at about 1:22; the mainnet shielded transaction at about 1:50 (the Token info beat, 24 s, sits before it so the Meteora sidetrack is shown; cut 2 review).
Live calls this run: three devnet buys of 0.5 ZEC (test money), one devnet launch, one devnet signature (opt-in). No mainnet action; mainnet pages are read-only.

## Said and shown

| Claim | Where | Source |
|---|---|---|
| Coins on Meteora that pay holders in ZEC, shielded if you opt in | shown (headline) and spoken | web/src/routes/Home.svelte headline; Meteora DBC launch layer (CLAUDE.md verified fact 3) |
| Launching is a form and one signature | spoken, shown (launch.mp4) | Launch.svelte; wallet.svelte.ts signOnly: the wallet signs once, the engine co-signs |
| Fee 1% on the curve, paid in ZEC, fixed at launch | spoken; shown "Trade fee 1%, fixed at launch" in the launch form preview (launch.mp4), "1% FEE ON CURVE" on the coin page, "Trading fee: 1% … fixed at launch" in Token info | LaunchPreview.svelte line 36; FixedPanel.svelte; CLAUDE.md fact 3. Other coins on the board show 6% and 2%: each coin picks its tier at launch; "fixed at launch" is per coin |
| Holders earn from the next payout | shown ("Holders start earning ZEC from the next payout.") | Launch.svelte success card |
| 0.5 ZEC buy, 70,496,308 PLANE, about a fifth to graduation | spoken; shown (buy.mp4: the bar flips from 14.9% to 22.3% between clip 11.0 s and 11.5 s, 44.9 s in the video, before "about a fifth" at 46.6 s) | buy-still.png; frame crops 2026-10-10 |
| Token info: in the launch window the fee starts at 99% and falls over 5 seconds, so bots can't buy up the launch; graduation at 6.67 ZEC; Meteora's pool after; liquidity locked for good; a Verify link per line | spoken; shown (fixed.mp4). The holder share is shown only (fee split strip, the curve fee), after the cut 3 review found "60% of every fee" overstated it; since 2026-10-12 the published share is 10%, so fixed.mp4 (recorded at 60%) must be re-recorded after the publish | fixed-still.png; FixedPanel.svelte (values read from the chain, each with a Solscan link); window.ts fixedWindowText; CLAUDE.md fact 3 |
| Rewards arrive as Solana ZEC by default; native ZEC in your own shielded wallet if you opt in; one signature, no transaction, no fee | spoken; shown | Shielded.svelte copy |
| PLANE is a Token-2022 mint with Dynamic Bonding Curve swaps in its history | spoken; shown | solana-proof-still.png (explorer.solana.com, devnet) |
| Mainnet round 1, 2026-10-07, on our own test coin, payout minimums lowered; fees claimed; shielded share swapped to native ZEC; paid two of our opted-in wallets in one shielded Zcash transaction | spoken; shown (close.mp4) | /api/treasury on snarks.fun (epoch-1791378654800, 2026-10-07T13:10:54Z, shielded count 2, 181,268 zats, zcashTxid 8a1c62d6…e3fb, swap near-1click); all three opted-in wallets are the team's (ai/progress.md handoff) |
| It's shielded, so there are no public inputs or outputs; (the 'doesn't decode version six' line was cut 2026-10-12 for length) it shows the block, the size and the fee; 15,000 zats is our rate for a two-output batch | spoken; shown | zcash-proof-still.png (mainnet.zcashexplorer.app: Tx Type Shielded, Public I/O 0/0, Shielded I/O 0/0, Orchard Action transfers 0, Version 6, fee 0.00015 ZEC). Batch fee 5,000 x (N+1) zats measured on regtest and on the 2026-10-01 mainnet 2-output batch (CLAUDE.md unknown 2, probe/FINDINGS.md); the engine's record for this round: 2 outputs, 181,268 zats |
| Public: your Solana wallet, its balance, that the pad paid a batch this week, and how much; hidden: which Zcash address you are paid to, where that ZEC goes next | spoken; shown (hidden.mp4) | web/src/components/HiddenList.svelte on the mainnet Shielded page, read word for word; handoff truth list item 5 |
| Round one on mainnet: paid | spoken; shown (close2.mp4: "#1 7 Oct 2026 … PAID", "0.0018 ZEC to 2 shielded addresses") | /api/treasury epoch-1791378654800 |

Cut (true but not shown this run, so not said): the devnet round's own Payouts page (see step 6), the 48-hour Solana ZEC round cadence, the 2-of-3 Squads vault, the shielded minimums, the memo text, the holder share (10% since 2026-10-12; shown in the Token info fee split, not spoken). Never said: "anonymous".
