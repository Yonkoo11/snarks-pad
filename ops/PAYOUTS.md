# Payout rounds: the one source of truth

Read this before touching a payout round, in every chat. If a number here disagrees with a memory, a
summary, or an older note, this file wins; if it disagrees with the live server, the server wins and
this file gets fixed in the same session.

Two scripts enforce it. Do not start a round until the first passes; do not call a round done until
the second passes.

```
bash ops/payout-preflight.sh snarksm      # before: is it safe to run a round right now?
bash ops/round.sh snarksm                 # the round (plain mode; resumes whatever is open)
bash ops/payout-postflight.sh snarksm     # after: did the money go where the ledger says?
```

Both check scripts are read-only. They never open an env or secrets file, never print a key, and
never change the ledger.

## 1. First five minutes in a new chat

1. Run the preflight. It prints PASS / WARN / FAIL lines and ends with SAFE TO RUN or DO NOT RUN.
2. Read the last section of `ai/progress.md`. Anything it claims is unverified until the preflight
   or postflight shows it.
3. If the preflight says DO NOT RUN, fix the FAIL line it names. Do not work around it.
4. Say which of the four states applies before any claim: designed, built, tested, proven.

## 2. What a round is

One run of `ops/round.sh <instance>` does, in order, and resumes from wherever it stopped last time:

1. Claims curve fees. Each curve coin with fees opens one Squads proposal that the owner must approve
   in the Squads app before the money moves. `bun scripts/squads-proposals.ts list` (through
   `ops/svc-run.sh`) shows what is waiting. A plain round can open a proposal for a coin you did not
   expect; check the list before saying "nothing to approve".
2. Splits the claim by policy (section 4) and writes one ledger row per holder.
3. Sends Solana ZEC to holders who get Solana delivery (kind `solana`, row gets a real signature).
4. Marks holders it cannot pay yet as carried (section 5). Their row keeps a `carried:` tag, the
   amount moves to the `carry` table and is added to their next payout.
5. Swaps the shielded holders' share to native ZEC (1Click) and pays them in one Zcash transaction
   signed by `zcash-devtool` (kind `shielded`, row holds `zcash-intent:` until the Zcash tx exists).
6. Sends the team share to the team wallet.

Epoch status: `harvesting` (claims in flight), `partial` (some steps done, some pending; the next
run resumes), `needs_attention` (a step failed and needs a human), `ok` (everything sent). The
treasury API counts only `needs_attention` in `epochsNeedingAttention`. A `partial` epoch with unsent
rows does not show up there, which is why the preflight queries the ledger directly.

## 3. Instances and addresses

| | devnet `snarks` | mainnet `snarksm` |
|---|---|---|
| API port | 8787 | 8789 |
| Data | `/var/lib/snarks/data/devnet.sqlite` | `/var/lib/snarksm/data/mainnet.sqlite` |
| Pause file | `/var/lib/snarks/data/PAUSED` | `/var/lib/snarksm/data/PAUSED` |
| Env files | `/etc/snarks/*.env` | `/etc/snarksm/*.env` (never read them) |

Shared: `/opt/snarks/bin/zcash-devtool` and its `.sha256` pin file (both instances sign with it).

Mainnet keys and accounts (public):

- Squads multisig `6zeFL9aTFeQwwG8HcEHC3k2Bw2CCU4q9GNHZUSx4d8wD`, vault `4VTJdjrFDnCNUqBeoRGqaZBfLjPDMdwbPhX4jDvgWjUY`
- Keeper `HEB9rraBupdhPPkPa6417PVpNwLWFSWc4ZkhtqkEsiMS`, keeper ZEC account `AXwgXQ55q8hQZSEBMaRpWpH8ab1R2ccWYd8FYtRgu3Bn`
- ZEC mint `A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS`
- Team wallet `9KzyvgydD7mJACY1QKALd6gdapnJ2WmMzCQMFrETsssj`

## 4. Policy numbers (from `engine/src/dbc/tiers.ts`, confirmed by `/api/treasury` `.policy`)

- Holders get 2,500 bps (25%) of the whole curve fee. Meteora keeps 2,000 bps. Of what we actually
  claim, holders get 3,125 bps (31.25%) and the team 6,875 bps (68.75%) on a coin with no creator cut.
- SARAH (`2AQHKoCv…`) has a 40% creator cut, so its claimed amount splits 62.5 / 37.5.
- Older rules that still show up in old rows: 12.5% holders (before 2026-10-12), dust floor
  5,000 zats, 30,000 zats minimum for a wallet with no ZEC account.

Compute splits from the engine's numbers, not by hand. A hand split of SARAH was wrong once (2026-11-06).

- A coin with no eligible holder at the payout is not claimed; its fees stay on the curve (default,
  `PAD_NO_HOLDER_FEES=pool`). `--collect-team` sets `team` for one round: such a coin is claimed and the
  whole claim is the team's, recorded under the coin's mint with no holder share (owner rule 2026-11-16).
  The choice is written per coin before its claim starts, so a resume finishes it the same way.

## 5. Carried rows

- `carried:new_account_below_rent`: the holder's reward is smaller than the rent for a new ZEC token
  account. Carried until the total covers rent.
- `carried:account_closed_after_keeper_paid_rent`: we paid to open the account, the holder closed it.
  Carried; a second rent payment is not spent.

Carried money is in the `carry` table and is owed. It is not lost and not "paid".

## 6. Modes of `ops/round.sh`

| flag | what it does |
|---|---|
| (none) | plain round, holds claim kinds `damm_position,surplus` |
| `--samples` | dry sample of the split, pays nothing |
| `--take` | claim only |
| `--all-holders` | team share 0, everything to holders (owner one-off, 2026-10-16) |
| `--all-holders-full` | same, and the 30,000-zat new-account minimum dropped to 1 |
| `--pay-everyone` | team 0, every minimum dropped to 1, closed accounts paid too |
| `--team-bps N [wallets]` | team share N bps for this run, listed wallets left out, every minimum dropped (owner one-off, 2026-10-28) |
| `--collect-team` | plain round, and a coin nobody holds is claimed for the team (section 4); one Squads proposal per such coin (owner rule 2026-11-16) |
| `--collect-team-batch` | the same rule in a batch round: every claim, the no-holder coins' included, in one Squads batch, one approval; holds only the surplus, and the flag must ride along on any resume of that round (owner choice 2026-11-16) |
| `--batch-pay-everyone` | batch round, normal team share, every holder minimum dropped to 1 zat, closed accounts reopened (keeper pays 1,488,440 lamports per account), shielded sent under its floor; the flag must ride along on a resume (owner choice 2026-11-23) |
| `--pay-carried` | plain round that claims nothing new (no Squads proposal) with every minimum dropped, both shielded swap floors included (`PAD_SHIELDED_MIN_SWAP_ZATS` and the bridge guard `PAD_SWAP_MIN_ZATS`); pays what an earlier round carried (2026-11-23) |
| `--batch`, `--batch-closed`, `--batch-team-bps N` | one Squads batch per round, one approval; holds only the surplus (the DAMM position is claimed); the batch flag must ride along on a resume. Per-coin was the mainnet default on 2026-11-07; `--batch-team-bps 0` ran 2026-11-15 (section 8) |

Default is the plain round. Any other flag needs the owner's go in the same chat.

`round.sh` runs the preflight itself before any paying mode and refuses on a FAIL. `PAYOUT_PREFLIGHT=skip`
bypasses it: owner's go in the same chat only, and the skip is printed on the record.

Before the preflight, `round.sh` checks that every `PAD_*` name on the chosen command line is read by the
engine the server actually runs (`/opt/<instance>/repo/engine/src`, read-only over ssh) and refuses with
the server's commit if one is not. The flag a server does not know is dropped without a word by `env`,
so the round runs in another mode (section 8, 2026-11-16). The fix is always `bash ops/update-instance.sh
<instance>` first; there is no bypass.

Ledger row tags you will see in `payouts.sig`: a real Solana signature (sent), `fallback_solana:<sig>`
(a shielded holder paid on Solana instead), `zcash-intent:<time>` (shielded, waiting on the Zcash
transaction), `carried:<reason>` (owed, section 5), `zero_after_fee` (share smaller than the fee, nothing
to send), NULL (not attempted yet).

## 7. What needs a fresh owner go

- Approving a Squads proposal (owner does it in the Squads app; one approval covers one proposal).
- Any ledger edit by hand (UPDATE/INSERT/DELETE on the live database).
- Restarting or starting `snarksm-keeper`.
- Replacing `/opt/snarks/bin/zcash-devtool` or editing its pin in the env files. The owner does it with one
  command from this machine, `bash ops/devtool-upgrade.sh` (`--check` first is read-only and safe for anyone).
  It ships the build script from this checkout (the server's repo copy is older), builds (same pinned library, plus one line setting the mainnet NU7 height 3,543,405),
  checks the build recorded that height, backs up the old tool and both treasury
  wallet folders to `/var/backups/<instance>/`, installs, pins, restarts `snarks-api`, `snarksm-api` and
  `snarks-keeper` (they read the pin at start), opens each wallet read-only and ends with the preflight.
  `snarksm-keeper` is never started by it.
- Posting any reply to a holder. Drafts only; the owner posts.
- Running `--collect-team` or `--collect-team-batch`: both move fees nobody holds to the team; the first opens one
  proposal per coin, the second one batch for the whole round.

## 8. Lessons, dated

- **2026-10-16, keeper started by hand.** A keeper copy running as a transient `run-u*.service` next
  to the real unit double-ticked the ledger. Preflight lists those units; stop them before a round.
- **2026-11-06, stale team row.** A team transfer row from an older epoch was still unsent while a
  new round ran. Postflight counts unsent rows per epoch, not just the latest.
- **2026-11-16, fees nobody holds.** The no-holder rule (audit S6) kept fees on the curve with no way
  out: six coins (JOSE, ZEBRIGRADE, ZCAT x2, PINKPIZZA, RIBBIT) held ~0.058 ZEC that no round could
  claim, and no held bucket existed for the 30-day release to act on. The owner's rule: collect them
  to the team, one round at a time, `--collect-team`.
- **2026-11-07, NU7.** Zcash mainnet activated NU7 at height 3,543,405 on 2026-11-03. The signing
  tool on the server (commit 5a26ee8, zcash_protocol 0.10.5) signs with the old branch id and every
  shielded send is rejected with "incorrect consensus branch id". The round paid 166 Solana holders
  and left 8 shielded holders plus the team transfer pending. Fix: `bash ops/devtool-upgrade.sh`
  (section 7), then rerun the round. The newer library release (d0f7899) does not compile with the
  tool's code (7 errors), so the build keeps the pinned library and applies upstream's one-line height
  change (librustzcash f53a9b4). Preflight fails whenever the chain tip is past NU7 and the installed
  tool has no `.nu7-height` file reading 3543405. State: TESTED 2026-11-08, not yet proven by a second clean round. The round after the upgrade
  paid the 8 shielded holders in one Zcash transaction (93ad855c…, mined at block 3550675, after NU7) and sent the team transfer.
  After the tool swap run `bash ops/wallet-upgrade.sh` (owner-run): the new tool needs a wallet database upgrade or sync fails with
  "no such table: transparent_spend_locator_map". Trap found the same day: the copy of `build-devtool.sh` on the server
  is older than this checkout and would have rebuilt the stale tool; the upgrade script copies the
  local one first. Also: the devnet keeper and both APIs read the pin at start, so a pin change
  without a restart leaves them refusing the new tool.
- **2026-11-07, stale expected count.** The build script asserted 14 library pins; the file has 13, and the
  build looped 36 minutes. A check that compares against a hardcoded count must be run on the real file first.
- **2026-11-07, dead build looped.** The wait loop never noticed a stopped build. It now reads an exit marker
  and prints the log tail.
- **2026-11-07, RPC batch order.** The public Solana RPC answers a batch in any order; preflight read the wrong
  reply as the SOL balance and failed falsely. Pick replies by `id`, never by position.
- **2026-11-07, relative build path.** `build-devtool.sh ./out` wrote into a temp dir that was then deleted. The
  output path is now made absolute. The patched cargo checkout persists, so the patch step is idempotent.
- **2026-11-08, postflight false FAILs.** The postflight counted the team transfer twice (as a sent row and as
  the team share) and sent the 64-character Zcash transaction id to the Solana RPC as a signature. Both fixed;
  the signature check now says so when the RPC gives no answer instead of printing zeros. "expired unmined" on
  tx 8ee6dee4… was a never-mined attempt (not on chain), re-sent as 93ad855c…; no double pay.
- **2026-11-07, wrong port.** Mainnet API is 8789. Port 8787 answers too, with devnet numbers, so a
  wrong port looks healthy. Use the instance table above.
- **2026-11-07, unexpected proposal.** A plain round opened a Squads proposal for a fourth curve
  coin. Run the proposals list after every claim step and before telling the owner "done".

- **2026-11-15, round claimed nothing.** With the keeper off nothing takes holder samples, and a coin is claimed only with 3 samples in its window. `--batch-team-bps 0` ran, wrote an `ok` epoch with harvested 0. Fix: `bash ops/round.sh snarksm --take` three times (a minute apart worked) before the round.
- **2026-11-16, flag the server never heard of.** `--collect-team-batch` ran against a server still on 4e63afd, three save points before the team rule existed. `env` passed `PAD_NO_HOLDER_FEES=team` to an engine that never reads it, so the round ran as `--batch`: Squads #67 is a plain batch of 3 claims, and the 20 no-holder coins stayed in the pool. Nothing wrong was paid. The round now refuses any `PAD_*` name the server's engine does not read (section 6). Order after a code change that adds a flag: deploy, then run.
- **2026-11-17, batch close never retried.** After #67 paid, the close of its Squads batch accounts failed with `BatchNotEmpty Left: 3 / Right: 0`: the three inner closes landed, the batch close went out as its own transaction and its preflight ran on a node that had not seen them. #63 and #66 failed the same way on earlier runs and nothing ever retried them (the engine only finished the current epoch), so their rent (#63 ~11M lamports, #66 and #67 1,112,520 each) is still locked and their `squads_batch:*` metas are still in the DB. Fix (engine, tested 2026-11-17, not deployed): the batch close rides in the same transaction as the last inner closes, and every round end sweeps every lingering `squads_batch:*` meta. Proof is the first round after the deploy: no close error in the log, the three metas gone, keeper SOL up by the rent.
- **2026-11-17, `--take` did nothing and said nothing.** The 2026-11-16 flag gate greps the command for `PAD_*` names; `--samples` and `--take` carry none, so grep exited 1 and `pipefail` killed round.sh before the ssh, with no output. The owner's `--take` stored no sample. Fix: the grep tolerates no match (`|| true`); `--take` prints `stored samples of N coins at <time>` on success. A round.sh run that prints nothing did nothing.
- **2026-11-17, a `!`-prefix round died at two minutes and took its error text with it.** The owner ran `bash ops/round.sh snarksm --collect-team-batch` with the chat's `!` prefix, which kills the command after two minutes. The round itself kept running on the server (svc-run.sh starts it as a transient `run-uNNNN.service`): it opened Squads #68 with 16 claims (the other 8 coins were under the 10,000-zat minimum), the keeper approved 1 of 2 at 02:11:11 UTC, and the unit exited 1 at 02:11:38 during RPC reads of the batch wait, 27 s later, with no keeper transaction after the approval. The pipe was already dead, so the error text is lost; only a chain-unavailable RPC error can reach exit 1 (`engine/src/rpcGuard.ts`: 2.5 s timeout, breaker open after 3 failures), so an RPC hiccup is the likely cause. Nothing was mispaid; the resume with the same flags pays, closes #68 and sweeps #63/#66/#67. Rules: run rounds from the Terminal app, or let the chat run them with a 10-minute timeout, never with `!`. To reconstruct an exit 1 after the fact: the unit's journal (`systemctl list-units 'run-u*'`, then `journalctl -u run-uNNNN`), the epoch row in the DB, the batch state on chain, and a simulated close.
- **2026-11-17, the ssh session outlived the round.** The resume of #68 finished on the server at 19:25:18 UTC (`run-u68257`, exit 0) but the chat's ssh never returned and hit its 10-minute cap; the postflight hung the same way at 4 minutes. The scripts set no keepalive, so a dead path was never noticed. `round.sh`, `payout-preflight.sh` and `payout-postflight.sh` now pass `ServerAliveInterval=15 ServerAliveCountMax=4` (a dead path closes within about a minute). A round.sh that hangs after the round is checked like the `!` case above: the unit's journal, the epoch row, the chain. Never run it again to find out.
- **2026-11-17, the ledger line counts re-carried money.** Postflight FAIL `ledger total is off ... (-271640 zats)` on epoch-1794881315496: the 11 carried rows were the previous epoch's 11 carried rows again (same wallets, same amounts, equal to their `carry` balances), rolled into rows and carried back with 0 new zats (every wallet with carry gets a row each round; `carryAndClosePayout` nets to 0). harvested − team − creator was 0 zats. When every carried row equals the previous epoch's row for the same wallet and kind, the gap is prior carry, not missing money: say so in the report, with the previous epoch's `carried` sums beside it. The formula is unchanged; subtracting re-carried balances from the ledger line is the owner's call, since it turns this FAIL into a PASS.

## 8b. Team shielded payout (built 2026-11-08, off until the owner sets it)

The team's share can be paid to a Zcash unified address. Two server settings, both unset today (= the team is paid on Solana as before):
- `TEAM_ZCASH_ADDRESS`: the address. Checked every round against the configured Zcash network (`config.zcash.network`), unified, Orchard receiver. A bad one never stops a round: the team is paid on Solana and an alert `team_zcash_address` shows.
- `TEAM_SHIELDED_MAX_ZATS`: the most the team sends shielded per round. First live value `1000000` (0.01 ZEC) as a dust round. The rest of the team share stays Solana ZEC and sweeps to `TEAM_WALLET` as before.

How it works: the slice is one more shielded row (flag `team`) in the same swap as the holders', planned after them. It is bounded by the ceiling, by the room left under `PAD_SWAP_MAX_ZATS`, and by the team share minus its reserve. The team never starts a swap by itself: with no opted-in holders in the swap (or holders under the swap minimum, who are carried) there is no slice. A swap that fails or is returned does NOT carry the slice: it goes back into the team's Solana ZEC (row closed as `carried:team_to_solana`) and sweeps to `TEAM_WALLET` as usual. If the swap loses value, the team slice absorbs the loss first and holders are cut only after it is used up. The slice actually delivered is recorded per epoch, and the team ledger counts only that, so it cannot be paid twice.
Accepted risk: a failure of the shared swap also delays the holders.
`PAD_SWAP_MAX_ZATS` default is now 2 ZEC (was 0.5). The 3% loss abort is unchanged and is the protection.
Postflight shows the slice as `teamshielded`; a slice still pending or unsent fails the round.
Dust-round procedure: owner sets both settings, runs a normal round, confirms the 0.01 ZEC arrived in their wallet, then raises the ceiling in steps. Nothing here is proven on mainnet yet.

## 9. Reporting a round

Report only what the postflight printed: holders paid (count, zats, signatures re-fetched), carried,
shielded pending or paid (Zcash txid), team sent or pending, and the ledger difference line. Then
✅ DONE for what ran and passed, 📋 PLANNED for what did not. Save `ai/progress.md` with a
"What Changed (Plain English)" section and make a save point.
