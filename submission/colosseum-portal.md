# Colosseum portal answers, as entered 2026-10-12

Project: SNARKS pad. Hackathon: Crypto World's Fair, Zcash track. Due 2026-10-13 06:59 UTC (Oct 12, 11:59 pm PDT).
Status: saved as draft in the portal. Not submitted. The owner presses Submit.

## Tab 1: Project details

- Project name: SNARKS pad
- Brief description (public): A Solana launchpad on Meteora's Dynamic Bonding Curve where every coin trades against ZEC and holders get paid in ZEC every 48 hours, into their own shielded Zcash wallet if they opt in. Live on mainnet (first payout round 7 Oct); free test money at test.snarks.fun.
- Website: https://snarks.fun
- What are you building, and who is it for? (918/1000):
SNARKS pad is a launchpad on Meteora's Dynamic Bonding Curve where every coin is quoted in ZEC instead of SOL. Each trade pays a 1% fee, and 10% of that fee goes to the coin's holders every 48 hours, as Solana ZEC by default. A holder who pastes a Zcash unified address and signs one message gets native ZEC in their own shielded wallet instead. Behind that, the pad claims fees through a 2-of-3 Squads vault, swaps the opted-in share to native ZEC through NEAR's 1Click bridge, and pays everyone who opted in from its Zcash treasury in one batched Orchard transaction. The public can see that a batch was paid. It cannot see which address got what. It is built for holders of ZEC-paired memecoins on Solana, about 86,000 wallets that have received ZEC rewards and keep them public today, and for the people who launch those coins. Mainnet: snarks.fun. The same product on devnet with free test money: test.snarks.fun.
- Why build this, why now? (984/1000):
In the six weeks before September 24, ZEC-paired memecoins paid about 9,400 ZEC to 86,000 Solana wallets. 39,000 of those wallets had never held ZEC before. Almost none of it reaches Zcash. Bridging from those wallets is close to zero, as Raydium's CMO put it on the Zcash forum, because the way out is a bridge swap done by hand after every payout, with a 32,000-zat withdraw fee each time. Raydium's CMO asked the Zcash community where to send those holders, and Raydium's team funded the ZecHub guide for the manual route. Meteora, in the same weeks, asked for new DBC launchpads. The timing comes from Zcash's Ironwood pool, which went live on July 28. That made one batched shielded payout to hundreds of holders cheap, about 1% of an average reward instead of 6.5% per holder through the bridge. As far as I found, nobody had built a batched rail for it. I built it inside the hackathon window, ran the first mainnet round on October 7, and paid 47 holder wallets on October 12.
- Technologies: Meteora Dynamic Bonding Curve and DAMM v2 (TypeScript SDKs), Squads multisig, NEAR Intents 1Click, zcash-devtool (Orchard, Ironwood) with lightwalletd, Helius RPC, Phantom and Solflare wallets. Engine in TypeScript on Bun with SQLite; site in Svelte and Vite. Tests run on a local Solana validator and a Zcash regtest stack. AI coding tool: Claude Code.
- Chains: Solana, Zcash
- How the product uses them (419/500): Solana: every coin is a Meteora DBC pool quoted in Solana ZEC. Trades, fee claims through the Squads vault, holder samples and the Solana ZEC payouts all happen there. Zcash: the opted-in holders' share is swapped to native ZEC through NEAR Intents 1Click into the pad's Zcash treasury, then paid out once a week in one shielded Orchard transaction, up to 350 recipients, with a memo that ties each payout to its round.
- Category: DeFi. Mobile dApp: no.
- Team country: OWNER TO FILL
- Team Telegram contact: OWNER TO FILL (used for prize payment and accelerator interviews)
- Outside help (179/600): No. I built it and run it alone, using AI coding tools for the implementation. The design decisions, the review rounds and the mainnet operations are written up in the repository.
- Anything else (487/500): The whole money path has run on mainnet. Round 1 on October 7 claimed fees through a 2-of-3 Squads vault, swapped Solana ZEC to native ZEC through NEAR 1Click, and paid opted-in wallets in one shielded Orchard transaction. Round 2 on October 12 paid 47 holder wallets Solana ZEC in six batches. Every round is listed at snarks.fun/#/treasury. test.snarks.fun runs the same code on devnet with free test money. SECURITY.md in the repository says what was reviewed and what is not covered.

## Tab 2: Media and code

- Logo: OWNER TO UPLOAD (file in repo: site icon-512.png, 512x512; https://snarks.fun/icon-512.png)
- GitHub: https://github.com/Yonkoo11/snarks-pad
- Repo context: The repository holds the whole product: the launch and fee engine, the Zcash payout code, the website and the tests. The README lists what is live, what is not, and the fee split.
- Demo video: OWNER (YouTube, Loom or Vimeo, up to 3 min; local file video/out/demo.mp4, 167 s)
- Live product link: https://snarks.fun
- Access instructions: No login needed. snarks.fun is mainnet. test.snarks.fun is the same product on devnet with free test money: connect a Solana wallet set to devnet, launch a coin and trade it.
- Pitch video: OWNER (up to 2 min, Loom; script in pitch-video.md, deck in SNARKS-pad-pitch.pdf)
- X profile: https://x.com/snarkspad

## Tab 3: Team

One member, the owner (solo). OWNER completes the personal "submission profile" from the Team tab.

## Tab 4: Accelerator (private to organizers)

- How do you know people need this? (about 700/1000):
The need is documented by people outside this project. In the six weeks to September 24, ZEC-paired memecoins paid about 9,400 ZEC to 86,000 Solana wallets. Raydium's CMO wrote on the Zcash forum that almost none of it was bridged to Zcash: burns from those wallets totalled 78 ZEC. He asked where to send those holders. Raydium's team then paid a ZecHub bounty for a manual guide, because today the only way out is a hand-made swap after every payout. In the same weeks Meteora asked publicly for new DBC launchpads. What I do not have yet is proof that holders want shielded delivery. Six wallets have opted in on mainnet so far, and I will publish the counts on October 14 whatever they are.
- How far along, users? (598/1000):
Live on Solana and Zcash mainnet since early October. Six coins have launched on the pad, four of them by wallets that are not mine. One coin, $SNARKS, filled its curve and moved to DAMM v2. Two payout rounds have run. On October 7 a shielded batch paid two of my own wallets. On October 12, 47 holder wallets were paid Solana ZEC in six batches, most of them not mine. So far the pad has paid out about 0.031 ZEC as Solana ZEC and about 0.0018 ZEC shielded. Those amounts are small. Every round is listed at snarks.fun/#/treasury. test.snarks.fun runs the same code on devnet with free test money.
- Who else builds here? (835/1000):
EmberCurve is a live Meteora DBC pad that pays holders in Solana ZEC. On September 30 its wallet sent about 1,000 reward transactions in under three hours, and it is the fee claimer on 114 of the 380 ZEC-quoted DBC configs on mainnet. Another pad lets creators send holders ZEC, and since October 1 it can send a user's balance to a Zcash wallet, shielded on request, one payout at a time. StonkFun and its ZCAT coin are the biggest ZEC payers. pump.fun has holder rewards in the quote token. What they get wrong, as I see it: rewards land in public Solana wallets, and reaching Zcash is a manual swap per payout with a fixed 32,000-zat bridge fee each time. I pay every opted-in holder in one batched shielded transaction per round, about 1% of an average reward per holder instead of 6.5%. They have more users and more volume than I do.
- How do you make money? (403/500):
From the pad's share of the trading fee. On the 1% fee tier, 0.20% goes to Meteora, 0.10% to holders and 0.70% to the pad's team vault, so the pad earns 0.70% of volume on every coin launched on it, including coins from other creators. Fees are claimed through a 2-of-3 Squads vault. After the hackathon I plan to offer the shielded payout rail to existing ZEC-paying coins for a share of their payouts.
- How long, full time?: OWNER
- Where is each member based, in person?: OWNER
- Would this change after funding?: OWNER
- Legal entity / investment taken / fundraising / live token (Yes or No): OWNER
