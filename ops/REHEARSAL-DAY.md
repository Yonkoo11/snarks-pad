# Quiet Rehearsal: October 6

One-page checklist for the owner and operator. Extract from `ops/MAINNET-RUNBOOK.md` (gates G1-G14, sections 1-5) and `ai/plan.md` section 12. **No announcement. Real money. Real mainnet. Tiny amounts.** Owner at the screen for all signatures.

---

## Before we start

**Gates already closed (tick off if true).** Checked 2026-10-06 by the agent that staged `snarksm` (deployed, paused, every `snarksm` unit stopped and disabled except the nightly backup timer):
- [x] G1: Server runs the approved commit from `audit/GO-NO-GO.md`; `git log -1` on the Mac matches. `/opt/snarksm/repo` is byte-identical to commit `150a429` (463 files, the sha256 of each against `git archive`, nothing extra on the server). "S4 delta addendum (2026-10-06)" in `audit/GO-NO-GO.md` ends `Decision: GO` for that commit; the Mac's newer commits change documents only
- [x] G2: Server runs that commit and reads mainnet. Deployed by `git archive` over `/opt/snarksm/repo`, `bun install --frozen-lockfile`, files owned by `deploy`. A one-shot as `snarksm` through `ops/svc-run.sh` loaded the mainnet config (RPC host `mainnet.helius-rpc.com`), read the slot and two balances, and `scripts/epoch.ts` answered "payouts are paused, nothing was claimed or sent". The HTTP answer (`curl -s http://127.0.0.1:8789/api/treasury`) exists only once the API is started, after step 3a
- [x] G3: Backups leave the box: `snarksm-20261006T102227Z.tar.gz.age` is in `backups-remote/`, `pull.log` line at 10:22:34 UTC (a fresh backup on the server, pulled by `SNARKS_INSTANCES=snarksm ops/pull-backups.sh`)
- [x] G4: Restore drill passes on the newest archive: `ops/restore-drill.sh` on `snarksm-20261006T102227Z.tar.gz.age`, decrypted files on a RAM disk, printed `RESTORE DRILL OK` (integrity ok on `mainnet.sqlite` and the treasury wallet; 0 epochs, 0 opt-ins, 0 coins; wallet 0.00000000 ZEC; key files `keeper-mainnet.json` and `treasury.identity.age`)
- [x] G5: Backup age identity exists on the Mac plus one offline copy (paper or USB) (done 2026-10-06: second copy in Apple Passwords, verified "matches")
- [x] G6: Zcash treasury seed phrase written on paper, offline (done 2026-10-05: read on the server and shredded; `/root/snarksm-treasury-seed.txt` is absent, checked 2026-10-06)
- [x] G7: Only `keeper-mainnet.json` and `treasury.identity.age` in `/etc/snarksm/keys` (checked 2026-10-06; the devnet instance keeps its own test keys in `/etc/snarks/keys`, a different directory)
- [x] G8: `ZCASH_DEVTOOL_SHA256` is set and equals `/opt/snarks/bin/zcash-devtool.sha256`, which equals the binary's own sha256 (checked 2026-10-06); the wallet sync inside the dry run printed no "is not pinned" warning. The keeper's own start log is read when it starts
- [ ] G9: Uptime monitor on `https://<host>/api/coins` working; test once by stopping Caddy 2 minutes
- [ ] G10: Alerts reach the owner's phone (Telegram, or a Discord-style webhook); one test message received with the API stopped. Telegram, in order:
  1. Owner: in Telegram open @BotFather, send `/newbot`, copy the token it gives.
  2. Owner: save it on one line in `~/.config/snarks-pad/alerts.env` as `TELEGRAM_BOT_TOKEN=<token>`, then open the new bot and press Start.
  3. Operator (Mac): `ops/telegram-setup.sh`. It prints `chat found: <first name>` (the owner's) and the owner's phone shows "SNARKS pad alerts are connected."
  4. Operator (Mac): `ops/push-secrets.sh snarks`, then `PAD_ENV_FILE=~/.config/snarks-pad/rpc-mainnet.env ops/push-secrets.sh snarksm`. `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` must print `<set>`.
  5. Operator (server): `sudo systemctl start snarksm-health`, then `sudo journalctl -u snarksm-health -n 5 --no-pager`. While every `snarksm` unit is stopped the check fails by itself; once they run, stop only `snarksm-api` first (never the devnet API). The owner's phone shows `snarksm health: API does not answer...` and the journal says `telegram answered HTTP 200`.
  A Discord-style webhook still works instead: `ALERT_WEBHOOK_URL=<https url>` in the same file and the same two push commands (`ops/DEPLOY.md` section 6).

**Owner must close this morning:**
- [ ] G11: `curl -sI https://snarks.fun/i/placeholder.png` returns `200 image/png` with immutable cache; devnet test coin images stopped working after switch. Staged 2026-10-06: `PUBLIC_BASE_URL=https://snarks.fun` and `PUBLIC_DIR=/var/lib/snarksm/public` are in `/etc/snarksm/engine.env` and the folders exist (the instance was provisioned before they existed; without an https `PUBLIC_BASE_URL` the mainnet API refuses to start)
- [ ] G12: Run `sudo ops/svc-run.sh bun scripts/review-configs.ts --claimer <VAULT_0> --config 100=<CONFIG_ID>` → prints `0 mismatches` and `REVIEWED: 1 of 1 configs`
- [x] G13: Mainnet RPC decided (Helius or Alchemy); usage plan covers launch day; `PAD_RPC_MAX_PER_SECOND` and `PAD_RPC_SCAN_MAX_PER_SECOND` set in `/etc/snarksm/engine.env`; restarted; test with `RPC host` line of both units. Done for the server's RPC, 2026-10-06: Helius free plan, key in `/etc/snarksm/secrets.env`; `PAD_RPC_MAX_PER_SECOND=8`, `PAD_RPC_SCAN_MAX_PER_SECOND=1`, `PAD_HOLDER_COUNT_TTL_MS=600000`, `PAD_RPC_MONTHLY_CREDITS=1000000` read back from `engine.env`; the config one-shot read through the guard and the meter counted it (`rpc last hour: 3 calls, ~3 credits`). The units are not started, so each unit's `RPC host` line is read at start. **The site's own browser RPC is a separate, open question** (`ai/progress.md`, "Needs your call"): the mainnet site is not built yet
- [ ] G14: Clock synchronized (`sudo /opt/snarksm/repo/ops/timesync.sh --check` says yes); margin measured during the rehearsal with `window-clock-tx.ts` in mainnet mode (the probes must end `the one-second margin held`). Sync half done 2026-10-06: `System clock synchronized: yes`, NTP service active; the margin is still to be measured
- [ ] Keeper float topped to 0.2 SOL (2026-10-06: the keeper holds 0.1 SOL and the owner key 0.05 SOL, both read on chain; the `squads-create.ts` dry run shows a Squads fee of 0 lamports, so 0.1 SOL covers steps 3a and 3b. The low-balance rule below is set for this 0.1 SOL)
- [ ] Outreach step 1 message sent (forum reply with opt-in link)

---

## What you will sign, in order

**Step 3a: Create the multisig (keeper pays; you read, not sign)**

Operator runs: `sudo ops/svc-run.sh bun scripts/squads-create.ts --owner <OWNER_PHONE_PUBKEY> --backup <BACKUP_PUBKEY>`

You read on screen and check against paper:
- **Owner address:** AjL8K3j8zxtg2aWvhUYDmuREGXwF2JwqmpzxoDP2V4et (your phone wallet)
- **Backup address:** 3cyJzmC7izcQJG2oPK7sBwrhj3Dx7BYuZ7Bzevujgf1c (your offline key)
- **Keeper address:** the server's own (new address, unique to this server)
- **Threshold:** must say 2
- **Time lock:** must say 0
- **Config authority:** must say none

If all match, operator reruns with `--i-understand-this-creates-a-permanent-multisig`. Write down the multisig address and its vault 0 address. This is permanent and never changeable.

**Step 3b: Create the DBC config (permanent, with launch window)**

Operator runs: `sudo ops/svc-run.sh bun scripts/config-create.ts --multisig <MULTISIG_PDA>`

You check on screen:
- **Fee claimer:** matches vault 0 from step 3a
- **Leftover receiver:** matches vault 0
- **Quote mint:** A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS (real ZEC)
- **Base fee:** cliffFeeNumerator 990000000 (99%)
- **Window:** 99% in first second, falling over 5 steps of 1 second each, then 1% for good
- **Migration threshold:** set for the coin's life after the hackathon (not to fill by Oct 12)
- **Partner LP lock:** 100% locked for good
- **Creator fee:** 0%

Line to stop: if any other value appears, say "STOP" and do not proceed.

Operator reruns with `--i-understand-this-creates-a-permanent-config`. Config read back and checked to the unit. Must end `DONE`. Write down the config ID.

**Step 3c: Launch $SNARKS**

Launch from the site's Launch page with your phone wallet.

Check on screen:
- **Program:** Meteora DBC
- **Fee payer:** your phone wallet
- **Picture:** the mascot from this repo
- **Creator wallet:** blank (because 1% tier has no creator share)

After it lands, check the explorer:
- Pool exists
- Mint authority is null
- Picture shows in `https://snarks.fun/m/<mint>.json`

**Step 3d: First claim approval**

Keeper proposes via Squads app (you receive it on your phone). You open the app.

Check:
- **Decoded transaction:** Meteora `claim_partner_trading_fee`
- **Receiver:** keeper's ZEC account (shown on screen)
- **Threshold:** 2 members required

Only approve if the receiver is the keeper's ZEC account. Never approve config changes.

---

## What I run between your signatures

1. (After 3a) Write multisig and vault 0 to `engine.env`; restart both units
2. (After 3b) Write config ID to `engine.env`; restart both units
3. (After 3c) Verify pool on explorer; wait 24 hours
4. Start keeper epoch 1; monitor treasury page

---

## The first round (Oct 6-7)

After the keeper starts, it will:
1. Read claimed ZEC from the pool (section 5 reconciliation)
2. Pay Solana ZEC holders in batches
3. Swap opted-in holders' total to native ZEC via NEAR 1Click
4. Batch them to their u1 addresses in one Ironwood transaction

What you watch (treasury page, one per epoch):
- **Paused?** Must say false
- **Epochs needing attention?** Must say 0
- **Covered?** Must say true
- **Alerts table?** Must be empty
- **Keeper log?** One `epoch` line, no `error` lines, at most 2 attempts

In Zodl (your Zcash wallet), you will see:
- A note arrived with a memo
- Amount matches the treasury page's payout for your address

---

## If anything looks wrong

**Pause at once:** `sudo -u snarksm touch /var/lib/snarksm/data/PAUSED` (the mainnet instance is `snarksm`; the `snarks` names are the devnet demo's and pausing them does nothing here)

This stops the keeper at its next safe point. Fees stay in the pools. You can claim later.

Do this if:
- Reconciliation diff is not 0 (claimed vs paid vs carry)
- Any epoch says `needs_attention` or fails 3 times in a row
- Keeper SOL drops below 0.02, or more than 0.02 spent in one epoch. **Rehearsal value: the keeper holds 0.1 SOL. Raise the line back to 0.05 before the beta, when the keeper holds 0.2 SOL** (`ops/MAINNET-RUNBOOK.md` section 4 says 0.05). Nothing watches this for you: neither the engine nor `ops/healthcheck.sh` reads the keeper's SOL, so read it yourself before each signing step and after each epoch (the `keeper SOL` line of `sudo ops/svc-run.sh bun scripts/swap-live-check.ts --amount 1000000`, which sends nothing, or the keeper's address on an explorer)
- A shielded payout is below the quote's `minAmountOut`
- A payout txid not mined within 1 hour
- Meteora pauses or changes a graduated pool
- Server clock off by more than a minute

**Stop the keeper:** `sudo systemctl stop snarksm-keeper`

**Rollback:** While paused, redeploy the previous commit with `ops/provision.sh <ip> --instance snarksm --mode mainnet --pubkey <admin key>.pub --ssh-user deploy --apply` (takes 5 min), restart `snarksm-api snarksm-keeper`, then `sudo -u snarksm rm /var/lib/snarksm/data/PAUSED` to resume.

**Resuming takes two steps, not one.** The instance was staged paused twice: the file above and `PAYOUTS_PAUSED=1` in `/etc/snarksm/engine.env` (any value but empty, 0, false, no or off pauses). To let the keeper pay for the first time, change that line to `PAYOUTS_PAUSED=0` (or delete it), restart `snarksm-keeper`, and remove the file.

---

## Done when

- [ ] Pool shows on Solscan with mint authority null and the $SNARKS picture
- [ ] Treasury page live on snarks.fun with step 3a/3b addresses
- [ ] Epoch 1 reconciliation diff = 0
- [ ] You received your shielded note in Zodl with the expected amount
- [ ] No `error` lines in keeper log
- [ ] Alerts table empty


---

## The first mainnet round: run on 2026-10-07 (evidence)

Plan: ai/MAINNET-RUN-PLAN.md (resized to the owner's 0.05 ZEC; two holder accounts, both opted in; four guards lowered for the run and restored after). Coin: $SNKTEST2 (9Kojx85j…fw7aT), hidden from the board.
- 12:12 to 12:22 UTC: 10 trades from the two holders, 0.24 ZEC of volume (the trades tape; the last two added after the first count came in under the swap guard). Phantom showed its red "could be malicious" screen once, on a wallet that had run out of SOL (failed simulation); after 0.01 SOL it did not return.
- 12:30:47 UTC: `snarksm-keeper` started (start line: mainnet, co-signer none), `PAD_FIRST_EPOCH_AT` 13:10:39, health timer on. Six holder samples planned in the window, all taken (holder_samples 10 rows). The API was restarted at 12:43 to read `PAYOUTS_PAUSED=0` (it had sent two "payouts are PAUSED" lines to Telegram from its old environment).
- 13:10:54: round `epoch-1791378654800` opened; two claims proposed (#1 $SNKTEST2, #2 $SNKTEST), decoded on the Mac (`scripts/squads-proposals.ts list`, read-only, public RPC): every receiver owned by the keeper HEB9…siMS. Owner approved both at app.squads.so with the owner wallet at about 13:32.
- 13:41:28: both claims executed (241,690 and 31,840 zats); split holders 181,268 / team 60,422; swap of 230,081 zats (holders' share plus the team's delivery reserve) deposited at 1Click, status PROCESSING.
- 13:56:32: 1Click SUCCESS, 205,081 zats received in the treasury; ONE shielded transaction `8a1c62d68714655f3784b47b7eee1de2e0ea6d5b5fdc8e275c8e2236e8f8e3fb` with two outputs (120,936 and 60,332 zats, pro rata to the holdings), mined in block 3,509,544 at 13:58:30 UTC; delivery cost 40,000 zats paid from the team's share (team net 20,422); round status `ok`; snapshot hash d499051a…, memo signature on Solana 5g7ZiyZu…; `epochsNeedingAttention` 0; no `error` line in the keeper log.
- 14:00: the four guards restored (`PAD_SHIELDED_MIN_PER_HOLDER_ZATS=100000`, `PAD_SHIELDED_MIN_SWAP_ZATS=1000000`, `PAD_SWAP_MIN_ZATS=1000000`, `PAD_SWAP_MAX_LOSS_BPS=700`), `PAD_FIRST_EPOCH_AT` cleared, keeper restarted; next round 2026-10-09 13:10:54 UTC.
- Cost to the owner: Meteora's 20% of about 0.0027 ZEC of fees, the swap's 25,000 zats and Zcash's 15,000 zats of delivery cost (paid from the team's own share), network fees: under $2.
- Still to confirm by the owner: the two notes in Zodl with the memo, and the site's memo check.

Done when (2026-10-07):
- [x] Epoch 1 reconciliation: claimed 273,530 = $SNKTEST2 241,690 (holders 181,268 + team 60,422, the team's part being delivery 40,000 + net 20,422) + $SNKTEST 31,840 held as that coin's orphaned proceeds (its only holder is the owner wallet, which is excluded; `claimOneCoin` holds the whole amount with no team cut until an eligible holder exists, engine/src/epoch/engine.ts); shielded sent 181,268 = 120,936 + 60,332; diff 0. The orphaned row itself was not read: the permission system refuses production database reads from this Mac; the public snapshot (`/api/epochs/epoch-1791378654800/snapshot`) lists $SNKTEST2 only, which is what that rule predicts
- [x] Memo check on the live site (2026-10-07 14:20 UTC, `POST /api/rewards/verify-memo`): the real memo returns the epoch, $SNKTEST2, 2 shielded outputs totalling 181,268 and the Zcash txid; a wrong epoch in the memo returns no match
- [x] You received your shielded notes in Zodl with the expected amounts (owner confirmed 2026-10-07, "received")
- [x] No `error` lines in keeper log
- [x] Alerts table empty
