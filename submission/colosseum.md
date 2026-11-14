# Colosseum Crypto World's Fair: SNARKS pad

Status: drafted 2026-10-08 (not filed). Deadline 2026-10-13 06:59 UTC (Oct 12, 11:59 pm Pacific). Registration on colosseum.com has to be done by then too, and the rules allow one product per person. Track: Zcash.
The fields follow the portal's own list (colosseum.com/hackathon, "What is the required information in the submission portal?", read 2026-10-08). Anything marked [owner] is yours to fill in or upload. Every claim below was checked against the code or the thesis file on 2026-10-08; the checks are listed at the end.

## Product name
SNARKS pad

## Brief description (one line)
A Solana launchpad where every coin trades against ZEC and holders get paid in ZEC each round, into their own shielded Zcash wallet if they want.

## Description
SNARKS pad is a launchpad built on Meteora's Dynamic Bonding Curve. Coins are paired with Solana ZEC instead of SOL. Each trade pays a 1% fee, and 10% of that fee goes to the coin's holders every 48 hours. By default it arrives as Solana ZEC. A holder who pastes a Zcash unified address and signs one message gets native ZEC in their shielded wallet instead. After that there is nothing to claim: the pad swaps the opted-in share from Solana ZEC to native ZEC through NEAR's 1Click bridge and pays everyone who opted in from its Zcash treasury, in one batched Orchard transaction a week. The public can see that the pad paid a batch. It cannot see which address got what.

The reason to build it: 86,000 Solana wallets have received ZEC as holder rewards from ZEC-paired memecoins, about 9,400 ZEC in all, and 39,000 of those wallets had never held ZEC before. Almost none of it reaches Zcash. Bridging from those wallets is close to zero (Ben at Raydium, from Dune data, in the Zcash forum on 2026-09-24). The way out today is a NEAR Intents swap done by hand after every single payout, each one paying the bridge's withdraw fee. SNARKS pad makes the shielded route the default result of holding a coin.

snarks.fun runs on Solana mainnet and Zcash mainnet. The first full round ran on 2026-10-07 on the team's rehearsal coin. The keeper took its holder samples, claimed the trading fees through a 2-of-3 Squads vault (two claims, approved by the owner), swapped the shielded share through 1Click, and paid the two wallets that had opted in, in one shielded transaction. No outside holder has been paid yet. The Treasury page lists every round with its transactions. test.snarks.fun is the same product on devnet with free test money, for anyone who wants to try a launch and a trade without spending anything.

A holder sees a coin page with the live fee and the next payout time, and a "Get my rewards shielded" flow in three steps. The How it works page says in plain words what is hidden and what is not. The word "anonymous" is not used anywhere on the site.

Some of the guard rails. Payouts and claims come from a keeper service with a kill switch. The pad's share of fees sits in a 2-of-3 Squads vault, so no single key can move it. A coin's fee, name and image are fixed at launch, and its liquidity is permanently locked when it graduates. The launch window is written into the Meteora config: a trade in the first second pays 99%, the fee falls in five equal one-second steps to the tier's fee, and the launcher's own first buy pays the tier fee. A bot buying in the launch block pays the cliff, and holders get their usual share of it. Review rounds S2 to S6 are in the repository's audit folder with their fix reviews. 1,450 tests run against a local Solana validator carrying the real Meteora and Squads programs, and against a Zcash regtest node.

## Blockchains and tools integrated
Solana mainnet. Meteora Dynamic Bonding Curve and DAMM v2. Zcash (Orchard, the Ironwood upgrade), zcash-devtool pinned to a reviewed commit and checksum, lightwalletd. NEAR Intents 1Click for Solana ZEC to native ZEC. Squads multisig. Helius RPC. Phantom and Solflare wallets. The engine is TypeScript on Bun with SQLite; the site is Svelte.

## Team
[owner] Your name, handle and a one-line background.

## Location
[owner]

## Logo
https://snarks.fun/icon-512.png (512 by 512)

## GitHub repository
https://github.com/Yonkoo11/snarks-pad (public, MIT; published 2026-10-08)

## Presentation video (two to three minutes)
[owner] Link. Plan: the problem (ZEC rewards that never leave Solana), the product in one sentence, the first mainnet round as the proof, the demand evidence, the ask.

## Product demo video (three minutes or less)
[owner] Link. Plan: launch a coin on the test site, trade it, opt in to shielded delivery, then show the mainnet Treasury page and the shielded receipt in a Zcash wallet.

## Go-to-market, demand validation, distribution
The demand evidence is dated and lives in the repository's company thesis. On 2026-09-23 Ben, Raydium's CMO, asked the Zcash community where to point the holders his channels reach, and said he would rather send them somewhere the community stands behind. On 2026-09-16 Meteora asked publicly for DBC launchpads and said it prefers projects that are live on mainnet with people using them. On 2026-09-29 the manual Solana-ZEC-to-shielded guide went live on ZecHub, paid for by a bounty Raydium's team funded. On 2026-09-24 a Zcash community member asked these holders to move their ZEC to native and shield it. What holders actually do points the other way for now: bridging from those wallets is close to zero. That gap is what the product closes, by removing the manual step.

Distribution runs through three channels. The trading terminals, once they list the pad: a conversation with Meteora's DBC lead on 2026-10-08 set up the common launch signer the terminals use to attribute launches, and the listing itself follows traction. Raydium's offer to put a destination in front of its holders. And the Zcash forum thread plus ZecHub, where the manual guide can point to the automatic path.

After the deadline, by 2026-10-26, the plan is to offer shielded delivery as an opt-in rail to one outside ZEC-paying coin on its own payouts. The thesis carries a kill test: seven days after the opt-in page is shared in the Zcash forum thread, fewer than 50 wallets with an active shielded opt-in on mainnet means shielded delivery is not wanted at this price, and the payout engine gets offered to an existing ZEC-paying coin instead of growing the pad.

## Paste order for the portal editor (Project details, read 2026-10-08 23:26 from the editor page)
- Where is your team primarily based: [owner] pick your country.
- Team Telegram contact: [owner] your handle (used for prize payment and accelerator interviews).
- Notes for judges, "Did anyone not listed on the team here do meaningful work on this project?" (600 max; 186 chars): No. One person built and operates it, with AI coding tools for the implementation; every design decision, the security reviews and the mainnet operations are in the repository.
- Notes for judges, "Is there anything else judges should know?" (500 max; 437 chars): The whole money path has run on mainnet: round 1 on 2026-10-07 claimed fees through a 2-of-3 Squads vault, swapped Solana ZEC to native ZEC through NEAR 1Click, and paid the opted-in wallets in one shielded Orchard transaction, all listed at snarks.fun/#/treasury. The test site (test.snarks.fun) runs the same code on devnet with free test money, so a judge can launch and trade a coin in a minute. SECURITY.md in the repository says what was reviewed and what is not covered.
- Media and code: logo https://snarks.fun/icon-512.png, repository https://github.com/Yonkoo11/snarks-pad, website https://snarks.fun, X https://x.com/snarkspad, the two videos when made.
- Team: your own profile; solo.

## As entered in the portal editor on 2026-10-08 (Project details, humanized, autosaved)
- What are you building, and who is it for (1000 max): SNARKS pad is a launchpad on Meteora's Dynamic Bonding Curve where every coin is quoted in ZEC instead of SOL. Each trade pays a 1% fee. 10% of that fee goes to the coin's holders every 48 hours, as Solana ZEC by default. A holder who pastes a Zcash unified address and signs one message gets native ZEC in their own shielded wallet instead. Behind that, the pad claims fees through a 2-of-3 Squads vault, swaps the opted-in share to native ZEC through NEAR's 1Click bridge, and pays everyone who opted in from its Zcash treasury in one batched Orchard transaction a week. The public can see that a batch was paid. It cannot see which address got what. It is built for the holders of ZEC-paired memecoins on Solana, about 86,000 wallets that have received ZEC rewards and keep them public today, and for the people who launch those coins. Mainnet: snarks.fun. The same product on devnet with free test money: test.snarks.fun.
- Why build this, why now (1000 max): In the six weeks before September 24, ZEC-paired memecoins paid about 9,400 ZEC to 86,000 Solana wallets. 39,000 of those wallets had never held ZEC before. Almost none of it reaches Zcash. Bridging from those wallets is close to zero, as Raydium's CMO put it on the Zcash forum, because the way out is a bridge swap done by hand after every payout, with a 32,000-zat withdraw fee each time. People were asking for a fix in public. Raydium's CMO asked the Zcash community where to send those holders, and Raydium's team funded the ZecHub guide for the manual route. Meteora, in the same weeks, asked for new DBC launchpads. Why now: Zcash's Ironwood pool went live on July 28. That made one batched shielded payout to hundreds of holders cheap, about 1% of an average reward instead of 6.5% per holder through the bridge. Nobody had built that rail. I built it inside the hackathon window and ran the first full mainnet round on October 7.
- Technologies (the form asks for AI tools too): Meteora Dynamic Bonding Curve and DAMM v2 (TypeScript SDKs), Squads multisig, NEAR Intents 1Click, zcash-devtool (Orchard, Ironwood) with lightwalletd, Helius RPC, Phantom and Solflare wallets. Engine in TypeScript on Bun with SQLite; site in Svelte and Vite. Tests run on a local Solana validator and a Zcash regtest stack. AI coding tool: Claude Code.
- Chains: Solana and Zcash ticked. How the product uses them (500 max): Solana: every coin is a Meteora DBC pool quoted in Solana ZEC. Trades, fee claims through the Squads vault, holder samples and the Solana ZEC payouts all happen there. Zcash: the opted-in holders' share is swapped to native ZEC through NEAR Intents 1Click into the pad's Zcash treasury, then paid out once a week in one shielded Orchard transaction, up to 350 recipients, with a memo that ties each payout to its round.
- Notes for judges, outside help: No. I built it and run it alone, using AI coding tools for the implementation. The design decisions, the review rounds and the mainnet operations are written up in the repository.
- Notes for judges, anything else: The whole money path has run on mainnet. Round 1 on October 7 claimed fees through a 2-of-3 Squads vault, swapped Solana ZEC to native ZEC through NEAR 1Click, and paid the opted-in wallets in one shielded Orchard transaction. Every round is listed at snarks.fun/#/treasury. The test site, test.snarks.fun, runs the same code on devnet with free test money, so you can launch and trade a coin in a minute. SECURITY.md in the repository says what was reviewed and what is not covered.
- Still yours: country, Telegram contact.

## Honest limits
One mainnet round so far, paid to the team's own opted-in wallets on a rehearsal coin. $SNARKS and four coins from other wallets launched on 2026-10-11, and $SNARKS has filled its curve and moved to DAMM v2; no outside holder has been paid yet, and the next round is the first that can pay one. No terminal lists the pad yet. The code is tested, not independently audited: the review rounds were run by the same team with tooling, and the audit folder says so.

## Checks behind the claims (internal, do not paste)
Fee split and 10% to holders: engine/src/dbc/reviewed.ts (creatorFeePercentage 0 on the 1% tier) and engine/src/config.ts (pad claim split 12.5/87.5 after Meteora's 20%, policy of 2026-10-12). Window 99% to tier in five one-second steps and the first buy at the tier fee: reviewed.ts REVIEWED_WINDOW, ai/api-contract.md "The window". Liquidity locked at graduation: reviewed.ts partner/creator locked LP percentages sum to 100 on every tier. Holder samples: api-contract.md (six per two-day window at random times). Numbers 86,000 / 9,400 / 39,000 and the dated asks: company/THESIS.md blocks 1 and 2. Kill test: THESIS.md section 6. Squads + Meteora programs in tests: engine/test/helpers/validator-up.ts. Test counts: the full chain lane of 2026-10-07 (1,450 pass, 131 files). First mainnet round: ops/DEPLOY.md and the Treasury page.
