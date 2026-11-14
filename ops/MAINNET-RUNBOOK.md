# Mainnet launch runbook

Written for the S3 go/no-go (audit/GO-NO-GO.md, 2026-10-04). It does not replace `ops/DEPLOY.md` (how the server is built)
or `ai/plan.md` section 4 (why). It is the order of operations for the first mainnet day and the first 72 hours.
Nothing in this file has been run on mainnet. The two dry runs in step 3 were run read-only against mainnet RPC on
2026-10-04 with throwaway placeholder keys; their output is in audit/GO-NO-GO.md.

Roles: **owner** = the person with the phone wallet and the offline backup key. **operator** = whoever runs commands on the
server (may be the owner). The keeper key is the only private key that lives on the server.

## 0. Gates before anything is signed (all must be true; tick each)

| # | Gate | How to check |
|---|---|---|
| G1 | `audit/GO-NO-GO.md` ends in `Decision: GO` for the commit being shipped | read it; `git log -1` on the Mac matches the commit named there or a later one whose tests are re-run |
| G2 | The server runs that commit | `ops/provision.sh ... --ssh-user deploy --apply --skip-devtool-build`; then `curl -s https://<host>/api/treasury` answers |
| G3 | Backups leave the box | Either `BACKUP_REMOTE=user@host:/path/` in `/etc/snarks/engine.env`, or the Mac pull job (`ops/install-backup-pull.sh`, DEPLOY.md section 7): the newest archive is in `backups-remote/` and `pull.log` is under 6 hours old |
| G4 | Restore drill on the newest archive passes | `ops/restore-drill.sh` on the Mac (DEPLOY.md section 7) prints `RESTORE DRILL OK` |
| G5 | The backup age identity exists in two places off the server | owner confirms: the Mac file plus a second copy (paper or USB in a drawer) |
| G6 | The Zcash treasury seed phrase is written on paper, offline | owner confirms; the wallet is the one `TREASURY_WALLET_DIR` points at |
| G7 | No owner or backup key is on the server | `sudo ls /etc/snarks/keys` shows only `keeper-mainnet.json` and `treasury.identity.age` (the devnet files are gone) |
| G8 | `ZCASH_DEVTOOL_SHA256` is set to the server's own `/opt/snarks/bin/zcash-devtool.sha256` | the keeper's start log has no "is not pinned" warning |
| G9 | External uptime monitor on `https://<host>/api/coins`, alert to the owner's phone | trigger it once by stopping Caddy for 2 minutes |
| G10 | Telegram (`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`) or `ALERT_WEBHOOK_URL` set in `secrets.env` and one test message received (DEPLOY.md section 6) | `sudo systemctl start snarks-health` with the API stopped |
| G11 | The files a coin's on-chain address names are served from the live name, by the mainnet instance's own directory | after the switch: `curl -sI https://snarks.fun/i/placeholder.png` is `200 image/png` with `cache-control: ... immutable`; `PUBLIC_BASE_URL` in `/etc/snarksm/engine.env` is `https://snarks.fun`; upload one picture on the Launch page and `curl -s` the returned address. Devnet coins launched before the switch point at the same name, which then serves mainnet files: their pictures stop answering (test coins, DEPLOY.md section 11) |
| G12 | The configs carry the launch window, to the unit | after step 3b (and 3b-tiers if the owner makes the other four): `sudo ops/svc-run.sh bun scripts/review-configs.ts --claimer <VAULT_0> --config 100=<CONFIG_ID> [--config 200=<ID> ...]` (read-only; mainnet mode) prints `0 mismatches` for every config, its `fee by second` line equals `99% 79.4% 59.8% 40.2% 20.6% 1% 1%` (the tier's own row for 2, 4, 6 and 10%) and the last line is `REVIEWED: N of N configs, 0 mismatches`. Any other line: launch on none of them |
| G13 | The mainnet RPC provider is chosen and its plan covers launch day | **Helius, free plan** (chosen 2026-10-06): 1,000,000 credits a month; getProgramAccounts costs 10 credits and every other call the engine makes 1 (helius.dev/docs/billing/credits, read 2026-10-06). **The key:** saved on the Mac in `~/.config/snarks-pad/rpc-mainnet.env` (one line, `HELIUS_API_KEY=<key>`; **never** in `rpc.env`, which local tests and agents read) and installed with `PAD_ENV_FILE=~/.config/snarks-pad/rpc-mainnet.env ops/push-secrets.sh snarksm`; then restart both units and read the `RPC host` line of each (DEPLOY.md section 12 has the same steps for the devnet endpoint). **The settings** are in `/etc/snarksm/engine.env` (not secrets; written 2026-10-06, no snarksm unit started): `PAD_RPC_MAX_PER_SECOND=8`, `PAD_RPC_SCAN_MAX_PER_SECOND=1`, `PAD_HOLDER_COUNT_TTL_MS=600000` (a coin's holder count and its holders table read the chain at most once in 10 minutes, not once a minute) and `PAD_RPC_MONTHLY_CREDITS=1000000`. The API and the keeper pace themselves, so the two caps add up to 16 a second and 2 for scans, against the plan's 10 and 5 (helius.dev/docs/billing/rate-limits, read 2026-10-06): a burst of both at once can draw a 429, which the circuit breaker and the database fallback absorb; if a unit's journal shows `rate_limited` lines, lower `PAD_RPC_MAX_PER_SECOND` to 5. **The engine measures itself:** the API and the keeper each write their calls per method to the `rpc_usage` table once an hour and log `rpc last hour: N calls, ~C credits (top: method n, ...)`; the keeper projects the month from the last 24 hours (all processes, times 30) and raises an `rpc_budget` alert at 50% of the credits and again at 80%, each at most once a day (`sudo journalctl -u snarksm-keeper | grep "rpc budget"`, the `alerts` table, `openAlerts` on the health line). **Upgrade trigger: a projection above 80% means Helius Developer**, before the plan runs dry (at 100% every call answers 429 and the site shows what the database holds, v2.8.1). The first 24 hours after a start project low (fewer than 24 hours of rows); devnet traffic (counted the same way since 2026-10-06, DEPLOY.md section 9) is a floor for launch day, not a forecast of it. The public mainnet endpoint is not a substitute: it rate-limits (`engine/scripts/swap-live-check.ts`) | Measured 2026-10-06: Alchemy free cannot (every getProgramAccounts answers 429 "compute units per second capacity"); the plan must allow getProgramAccounts on Token-2022. **Not yet seen:** the Helius free plan answering a mainnet getProgramAccounts on Token-2022 (its devnet endpoint did until the credits ran out on 2026-10-05); the first mainnet holder read after the key is installed is the proof.
| G14 | The server clock is synchronised and the mainnet clock margin was measured in the dry run (`window-clock-tx.ts`) | The launch window's fee is read off the clock: the chain charges by its own clock and the engine reads the server's one second back (`CLOCK_MARGIN_SECONDS`, `engine/src/dbc/window.ts`), so a server clock 1 to 2 s fast would open Buy while the chain still charges a step (audit/STRESS-REPORT-S4.md LW-02). **Server:** `sudo /opt/snarksm/repo/ops/timesync.sh --check` prints `System clock synchronized: yes` (`sudo ops/timesync.sh` turns a time client on and waits for the first sync; `ops/remote-setup.sh` runs it in its host steps; the health check fails every 5 minutes while the clock is not synchronised). **Margin, from the Mac, before the launch:** fund a throwaway key with 0.001 SOL (never a key that holds anything), then `cd engine && MAINNET_PROBE_KEYPAIR=<that key's file> SOLANA_MAINNET_RPC=<the mainnet URL> bun stress/s4/window-clock-tx.ts mainnet 6 --i-understand-this-sends-real-transactions` (6 self-transfers of 1 lamport, about 0.00003 SOL in fees) must end `the one-second margin held on every probe`. Any `ENGINE AHEAD` line: set `CLOCK_MARGIN_SECONDS` to 2, change the tests that pin it, redeploy, measure again. Measured so far: local 10 of 10 and devnet 6 of 6 held; mainnet never |

## 1. Keys and who holds them

| Key | Where | Backup | Can it move money alone? |
|---|---|---|---|
| keeper (Solana) | server only, `/etc/snarks/keys/keeper-mainnet.json`, snarks 0600 | none needed: it is replaceable. The owner + backup key remove it from the multisig | It holds the keeper's ZEC account (claimed fees between claim and payout, carry, the team share while `TEAM_WALLET` is unset). Yes for that balance. It cannot claim from the pools alone (threshold 2) |
| owner (phone wallet) | owner's phone | the wallet's own seed, on paper | No. Approves claims with the keeper |
| backup (Solana) | offline (paper or a hardware wallet never connected to the server) | itself | No. Rotation only: owner + backup remove a leaked keeper |
| Zcash treasury | server: wallet dir + `treasury.identity.age` | seed on paper (G6); nightly encrypted archive (G3) | Yes, the native ZEC in the treasury (at most one epoch's shielded payout plus the team's native ZEC) |
| backup age identity | Mac + second offline copy (G5) | itself | No; opens the archives, which contain the keeper key and treasury identity |

Rule: an owner or backup private key is never typed into, copied to, or stored on the server or in this repository.

## 2. Settings (`/etc/snarks/engine.env`, root:snarks 0640; secrets in `secrets.env`, root 0600)

| Variable | Value at launch | Notes |
|---|---|---|
| `PAD_MODE` | `mainnet` | |
| `SOLANA_MAINNET_RPC` | a keyed mainnet RPC URL; Helius, free plan (gate G13) | goes in `secrets.env` (the URL is the key). Helius keeps its key in the query (`?api-key=`), Alchemy in the path (`/v2/<key>`); the engine masks both in every log line (`src/util/redact.ts`, `test/rpc-url.test.ts`). `PAD_ENV_FILE=~/.config/snarks-pad/rpc-mainnet.env ops/push-secrets.sh snarksm` builds the Helius form from the mainnet key file (G13); an Alchemy URL needs a small change to it (a URL file as for the devnet instance, DEPLOY.md section 12) |
| `KEEPER_KEYPAIR_PATH` | `/etc/snarks/keys/keeper-mainnet.json` | a NEW key made on the server (`solana-keygen new --no-bip39-passphrase -o ...` as snarks); never the P3 probe key |
| `SQUADS_MULTISIG` | `<MULTISIG_PDA>` from step 3a | |
| `FEE_CLAIMER_PUBKEY` | `<VAULT_0>` from step 3a | |
| `DBC_CONFIG_ID` | `<CONFIG_ID>` from step 3b | |
| `DBC_FEE_BPS`, `DBC_INITIAL_MCAP_ZEC`, `DBC_MIGRATION_MCAP_ZEC` | **unset** | the engine refuses to start on mainnet with any of them |
| quote mint | none to set | mainnet is fixed to Solana ZEC `A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS` (`dbc/reviewed.ts`); DBC and DAMM v2 program ids come from the Meteora SDK constants |
| `TREASURY_WALLET_DIR` | `/var/lib/snarks/zcash/treasury-main` | a NEW mainnet wallet; never the testnet one |
| `TREASURY_IDENTITY_FILE` | `/etc/snarks/keys/treasury.identity.age` | |
| `TREASURY_ZCASH_ADDRESS` | the treasury wallet's default UA (`u1...`) | the swap refuses to start if the wallet does not own it |
| `ZCASH_LIGHTWALLETD` | a mainnet lightwalletd `host:port` | write a second one in this file as the manual fallback |
| `ZCASH_DEVTOOL_SHA256` | the server's own checksum | G8 |
| `PAD_SWAP_MAX_ZATS` | `10000000` (0.1 ZEC) | canary cap, week one (audit/STRESS-REPORT.md "Mainnet canary plan") |
| `PAD_RPC_MAX_PER_SECOND`, `PAD_RPC_SCAN_MAX_PER_SECOND` | `8` and `1` | the most calls, and the most getProgramAccounts calls, each process starts a second (G13); off unless set |
| `PAD_HOLDER_COUNT_TTL_MS` | `600000` | the wait between on-chain holder reads of one coin, for the count and the holders table (default 60000, never under 10000): each read is a 10-credit getProgramAccounts |
| `PAD_RPC_MONTHLY_CREDITS` | `1000000` | the plan's credits a month: the keeper warns when the projected month reaches 50% and 80% of it. Unset = no check; a value that is not a whole number stops startup |
| `PAD_SNAPSHOT_MIN_SAMPLES` | `3` (the mainnet default; leave unset or write 3) | non-numeric values now stop startup (S3-03) |
| `PUBLIC_DIR` | `/var/lib/snarksm/public` | coin images and metadata JSON; Caddy serves them (DEPLOY.md section 11). Filled by `ops/remote-setup.sh` |
| `PUBLIC_BASE_URL` | `https://snarks.fun` (the live name, https, no path) | **written on chain in every coin's metadata address and never changeable.** The API refuses to start on mainnet without an https value. `ops/remote-setup.sh` fills it from Caddy's sites file when empty: check it before the first launch (gate G11) |
| `TEAM_WALLET` | **unset** for week one | the team share stays in the keeper and shows in `GET /api/treasury` |
| `PAD_FIRST_EPOCH_AT` | an ISO time at least one sample window after the keeper starts | |
| `BACKUP_AGE_RECIPIENT`, `BACKUP_REMOTE` | the age public key; the off-box rsync target | G3 |
| `PAYOUTS_PAUSED` | **unset** (or `0`) | any other value pauses (S3-02) |

Keeper SOL float: 0.2 SOL, topped up by hand only.

## 3. The owner's signing steps (plain English, what to check on screen)

The two create commands print everything first and send nothing unless the long flag is added. Values printed by the
2026-10-04 dry run are in audit/GO-NO-GO.md; the real run must print the same field values except the addresses, and except the
config's base fee and first-buy flag: that dry run predates the launch window (2026-10-05), so its `cliffFeeNumerator 10000000` and
`enableFirstSwapWithMinFee false` are now `990000000` and `true`, with the three window factors of step 3b.

### 3a. Create the multisig (keeper pays; the owner signs nothing)
1. Operator, on the server: `sudo ops/svc-run.sh bun scripts/squads-create.ts --owner <OWNER_PHONE_PUBKEY> --backup <BACKUP_PUBKEY>`.
2. Owner reads the three addresses on screen against the ones written on paper: owner = phone wallet address, backup = the
   offline key's address, keeper = the server's keeper address. Threshold must say **2**, time lock **0**, config authority **none**.
3. Only if all match: run it again with `--i-understand-this-creates-a-permanent-multisig`. Write down the multisig address
   and its vault 0 address it prints. Put them in `engine.env` (`SQUADS_MULTISIG`, `FEE_CLAIMER_PUBKEY`).

### 3b. Create the DBC config (permanent), with its launch window
Since 2026-10-05 every config, this one included, carries the DBC fee scheduler as a launch window (audit/CONFIG-REVIEW-TIERS.md section 5; F-038, D-3):
99% in the pool's first second, five equal 1-second steps, then the tier's own fee for good, the launcher's own first buy exempt. The mainnet config step
therefore creates a scheduler config; there is no flat-fee config to make. The window is part of the reviewed values (`dbc/reviewed.ts` `REVIEWED_WINDOW`),
cannot be edited after creation, and is checked on chain by the read-back and by gate G12.
1. Operator: `sudo ops/svc-run.sh bun scripts/config-create.ts --multisig <MULTISIG_PDA>` (dry run).
2. Owner checks on screen: `feeClaimer` and `leftoverReceiver` both equal vault 0 from 3a; `quoteMint` is
   `A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS`; `poolFees.baseFee.cliffFeeNumerator 990000000` (99%), `firstFactor 5`, `secondFactor 1`,
   `thirdFactor 196000000`, `baseFeeMode 0`, `enableFirstSwapWithMinFee true`; the `Launch window (fee scheduler, linear)` line says
   `99% in the first second` ... `then the tier's 1% for good` and the `Exact:` line says `(990000000 - 10000000) / 5 = 196000000, a whole number`;
   `migrationQuoteThreshold 666666666` (6.67 ZEC); `partnerPermanentLockedLiquidityPercentage 100`; `creatorTradingFeePercentage 25` (since 2026-11-01 the 1% setup gives the creator 0.2% of a trade; the first 1% setup, used by $SNARKS and ZEPE, has 0 and stays as it is);
   `migrationFeeOption 2`. (The 1% fee after the window is the `10000000` in that `Exact:` line; the cliff is the 99%.)
3. Only if all match: add `--i-understand-this-creates-a-permanent-config`. The command reads the config back and checks
   every field, the scheduler fields and the fee after the last step to the unit included; it must end in `DONE`. Put the config id in
   `engine.env` as `DBC_CONFIG_ID`, restart both units.
4. Gate G12: `sudo ops/svc-run.sh bun scripts/review-configs.ts --claimer <VAULT_0> --config 100=<CONFIG_ID>` must print `REVIEWED: 1 of 1 configs, 0 mismatches`.
   If the owner opens the other four tiers, each is `config-create.ts --multisig <MULTISIG_PDA> --tier <bps>` with the same checks (its fee after the window and
   its `thirdFactor` are the tier's: 194000000, 190000000, 186000000, 178000000) and its own `--config <bps>=<id>` on the review.
5. Before the launch is announced: a pool's first 5 seconds cost up to 99% for everyone except the launcher's own first buy, so launch from the Launch page
   (the owner's first buy is in the launch transaction and pays 1%) and do not publish the coin's address until the pool exists. The coin page holds Buy
   for those seconds and shows a countdown; a bot that buys the launch block pays the 99%, shared as every fee is.

### 3c. Launch $SNARKS
Owner launches from the site's Launch page with the phone wallet. The wallet shows one transaction; check that the
program is Meteora DBC and the fee payer is the owner. Pick the coin's picture on the page (the mascot file from this repository) and fill the links
before signing: the picture, the name and the links are written into the coin's metadata file and its address on chain, and none of them can be
changed afterwards. The Launch page's Creator wallet (optional) field, under First buy, stays blank for $SNARKS (the 1% tier has no creator share, so there is
nothing to receive; the page shows the field switched off). After it lands: the explorer shows the pool, mint authority null, and the coin's picture (open `https://snarks.fun/m/<mint>.json`
and check `image` and `extensions`).

### 3d. Claim approval: one per payout round
The keeper proposes; the owner opens the Squads app on the phone. Two shapes exist:

**One proposal per claim (the default until the batch pilot is verified).** **Approve only if** the decoded transaction is a
Meteora `claim_partner_trading_fee` (or `claim_position_fee2` after graduation) and the receiver is the keeper's ZEC account.

**One batch per round (`ops/round.sh snarksm --batch`, `PAD_CLAIM_BATCH=1`).** The keeper puts every coin's claim into one
Squads batch and the owner approves once. Before approving, run `bun scripts/squads-proposals.ts list` on the server (or read the
keeper's log): it prints the batch's creator, size, every inner claim (number, instruction, coin, receiver and owner) and one
verdict line. **Approve only if** the verdict says every inner transaction is a known claim paying the keeper, the creator is the
keeper, and the inner count equals the number of coins the keeper listed. If the app shows fewer inner transactions than the list,
or any of them, wait and read again; do not approve.

**Never approve** a Draft (the keeper has not finished adding to it), a proposal that changes members, threshold or spending
limits unless you started it yourself, a batch or claim marked DO NOT APPROVE or WARNING, or one the tool says it could not read.

**If an inner transaction fails** (the app shows the batch stuck at N of M executed): the executed coins are paid and stay paid;
the keeper's next run resumes at the blocked one and names the coin and the kind in its log. The operator fixes the cause (most
often the keeper's ZEC account was closed, or the keeper is out of SOL) and runs the round again; no new approval is needed.

**Cancelling a half-executed batch** needs the owner's cancel vote plus the keeper's (threshold 2). The coins already executed
stay paid and attributed; the rest are forgotten by the keeper and go into a fresh batch on the next round, with a new approval.

**SOL float.** Every inner transaction holds about 0.0045 SOL of rent from the keeper until the round closes, when it comes back.
At 4 coins that is nothing; a 100-coin round needs about 0.5 SOL of headroom on the keeper.

## 4. Pause and rollback

Pause = `sudo -u snarksm touch /var/lib/snarksm/data/PAUSED` on the mainnet instance (the `snarks` names are the devnet demo's; no restart; the keeper stops at its next safe point, the
site shows the banner, fees stay in the pools). Resume = remove the file. Drilled on the devnet server 2026-10-04.

Pause at once when any of these happens (from the canary plan): a reconciliation diff other than 0; a holder receipt
different from its row; an epoch `needs_attention` or failing 3 runs in a row; a shielded delivery below the quote's
`minAmountOut` or a 1Click status the tests never saw; keeper SOL below 0.05 or more than 0.02 SOL spent in one epoch; a
payout row left `zcash-intent:` for more than one run; a shielded payout txid not mined within 1 hour (outside regtest the
engine marks a Zcash batch sent when devtool returns its txid; it does not wait for a block); Meteora pausing or changing a
graduated pool, or an upgrade of either program; the server clock off by more than a minute; any sign of server compromise.

Rollback of code: redeploy the previous commit with provision.sh while paused, then resume. There is no on-chain rollback:
the config and multisig are permanent; a leaked keeper is removed by owner + backup (Squads config transaction).

Server loss: provision a new server, restore the newest archive (DEPLOY.md section 7), make a NEW keeper key, rotate it
into the multisig with owner + backup, then resume. Never run two keepers at once.

## 5. First 72 hours: check every epoch (a person reads these)

1. Reconciliation from chain: claimed = drop in each pool's claimable fee; keeper ZEC moved = claimed - Solana paid - swap
   input; diff 0.
2. `GET /api/treasury`: `paused` false, `epochsNeedingAttention` 0, `covered` true; the `alerts` table empty.
3. Keeper health log: one `epoch` line per run, no `error` lines, attempts per epoch at most 2.
4. Shielded epoch (first one run by hand, watched end to end): 1Click deposit tx, delivery txid, treasury received vs the
   quote's `minAmountOut`, the payout txid mined (explorer), two opted-in holders confirm the note arrived with its memo.
5. Keeper SOL spent vs new ZEC accounts created.
6. Caddy log: 5xx count; `GET /api/treasury` p95.
7. Opted-in recipients under 350 (one Ironwood transaction); stop opt-ins before that.
