# Zecathon: SNARKS pad (track: Shielded Payments)

Status: drafted 2026-10-08 (not filed). Submissions due 2026-10-28 23:59 UTC (thezecathon.com; the time is in the site's own code, read 2026-10-05, company/ZECATHON-FIT.md). Rules as recorded on 2026-10-05: code written during the window, repository public by Oct 28, one submission per account, exactly one track, a two-minute video. Anything marked [owner] is yours. Every claim was checked against the code on 2026-10-08 (see the last section).

## Name
SNARKS pad

## Track
Shielded Payments

## Description
SNARKS pad pays memecoin holders in ZEC, and if they want it, straight into their own shielded Zcash wallet. It is a Solana launchpad on Meteora's Dynamic Bonding Curve where every coin is paired with Solana ZEC. Each trade pays a 1% fee and 10% of it goes to the coin's holders every 48 hours. By default that arrives as Solana ZEC. A holder who pastes a Zcash unified address and signs one message gets native ZEC instead, once a week, in one shielded transaction that goes out to everyone who opted in.

The payout works like a payroll run. The pad swaps the opted-in share from Solana ZEC into native ZEC through NEAR's 1Click bridge, into its own Zcash treasury, and then pays every opted-in holder from that treasury in one Orchard transaction: up to 350 recipients per transaction at 5,000 zats of fee per output, measured on regtest and on mainnet. On chain the public sees that the treasury paid a batch. It does not see which Zcash address got what. Nothing on Solana links a holder's wallet to a Zcash address either. The opt-in registry stays inside the pad. The published payout snapshot carries a count, a total and one salted commitment per shielded row, salted with a secret that never leaves the keeper's database, so a commitment cannot be tested against guessed amounts. A holder can see their own shielded status on the site only after signing a message with their wallet.

The site says what is hidden and what is not. Hidden: the receiving addresses and the per-holder amounts of the shielded batch. Not hidden: the Solana wallet balances the shares were computed from, the existence and total of the batch, and the pad's treasury address. The word "anonymous" is not used anywhere.

A few decisions keep that promise. An opted-in holder's money never falls back to the public rail: if the swap is refused for price, size or a provider outage, or the money is refunded, the share carries to the next shielded round. The only way out is the holder switching shielded delivery off, after which the carried share is paid on the public rail in the next round. A payout transaction that expires unmined is detected from the wallet's own record and sent again. Fees of a coin that nobody holds through a round are not claimed. Fees already held for such a coin wait 30 days; then a quarter goes to the team and the rest to the holders paid in that round.

snarks.fun has been live on Solana mainnet and Zcash mainnet since 2026-10-07. The first full round, on the team's rehearsal coin, claimed fees through a 2-of-3 Squads vault, swapped through 1Click, and paid the two wallets that had opted in, in one shielded transaction. No outside holder has been paid yet. The Treasury page lists each round with its transactions. The same product runs on devnet and Zcash testnet at test.snarks.fun with free test money.

The Zcash side of the repository: zcash-devtool built from a pinned commit, with its checksum recorded and checked before the binary runs; a treasury wallet whose key material sits in an age-encrypted identity file, never in an environment variable; batch sizing from measurements (5,000 zats per output, plus one); resume logic for a crash between the broadcast and the record; and a regtest stack (zebrad, zainod) that the test suite runs against.

## Repository
https://github.com/Yonkoo11/snarks-pad (public since 2026-10-08)

## Demo
https://test.snarks.fun to try a launch, a trade and the shielded opt-in with free test money. https://snarks.fun/#/treasury for the mainnet payouts.

## Two-minute video
[owner] Link. Plan: one holder opts in, one round runs, the receipt shows up in a Zcash wallet, and the Treasury page shows what the public sees.

## Disclosure
The code was written inside the window, from 2026-09-27 on, with the first mainnet round on 2026-10-07. The dates are in the repository history.

## Checks behind the claims (internal, do not paste)
Salted commitments: engine/src/epoch/snapshotFile.ts (rowSalt, one commitment per row, saltSecret kept in the keeper's database). Opt-out: web/src/routes/Shielded.svelte optoutMessage and api.optout; an opted-out carry is planned on the public rail next round (audit/S6-NEMESIS.md, phases 2 to 4). Expired payout resend: engine/src/zcash/devtool.ts parseSentTxStatus and the resume path (audit/S6-HUNT-PROGRESS.md B1). Orphan release 25/75 after 30 days: engine/src/epoch/engine.ts releaseStaleOrphans. Devtool checksum: engine/src/zcash/devtool.ts (sha256 against ZCASH_DEVTOOL_SHA256 before it runs). Identity file: engine/src/zcash/devtool.ts initWallet and payBatch take an age identity file; engine/src/config.ts treasuryIdentityFile. Batch limits: CLAUDE.md F-032/F-035 (regtest 20/100/625, engine cap 350, fee 5000 x (N+1)). Test site on Zcash testnet: ops/DEPLOY.md (zcash-testnet treasury, TAZ balance). First commit date: git log --reverse.
