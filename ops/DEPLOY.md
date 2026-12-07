# Deploying the pad to a fresh Ubuntu 24.04 server

State of this document (2026-10-03): steps 1-7 have run on one server (Ubuntu 24.04, devnet mode; record in section 9).
Items still marked UNVERIFIED below were not checked there.

Update 2026-10-05: the kit is instance-aware and the same server now also holds a staged mainnet instance next to the
devnet demo (section 10). Sections 1 to 9 describe the devnet instance `snarks`, so every `snarks` path in them is that
instance's; the mainnet instance `snarksm` has the same layout with `snarksm` in its place.

What runs on the server: the engine API (`scripts/api.ts`, listens on 127.0.0.1 only), the keeper (`scripts/keeper.ts`,
epochs and payouts), Caddy (HTTPS on 443, serves the static site and proxies `/api/*` to the API), and `zcash-devtool`
(built from source, checksum pinned). Solana RPC on the devnet instance is a QuickNode devnet endpoint, a full URL in
`secrets.env` (section 12; it was Helius' keyed devnet endpoint until 2026-10-05); Zcash goes through a public lightwalletd.

## 0. Before you start

| You need | Notes |
|---|---|
| Server IP, root SSH key login (Hetzner gives this) | the one-time first connection |
| A hostname with an A record to the IP | no domain yet: `203-0-113-7.sslip.io` for IP `203.0.113.7` works for Let's Encrypt (shared service; fine for a hackathon) |
| The admin public key | `~/.ssh/id_ed25519.pub`. It becomes the only login (user `deploy`). Never pass a private key anywhere |
| An age key pair for backups | `age-keygen -o ~/backup-age.txt` on **your Mac**. The public key (`age1...`) goes on the server, the file stays off it |
| The built site | `cd web && npm ci && VITE_API=real VITE_API_BASE=https://<domain>/api VITE_RPC=https://api.devnet.solana.com npm run build` |
| All changes committed | `provision.sh` ships `git archive HEAD` (committed files only) |

The browser talks to the PUBLIC devnet RPC. A keyed RPC URL in a web build is readable by every visitor. For mainnet use a
second Helius key restricted to your domain in Helius' dashboard (allowed domains), and put only that one in `VITE_RPC`.

## 1. Provision (one command, idempotent)

```bash
ops/provision.sh <ip> --domain <host> --pubkey ~/.ssh/id_ed25519.pub            # dry run: prints the plan, connects to nothing
ops/provision.sh <ip> --domain <host> --pubkey ~/.ssh/id_ed25519.pub --apply    # first run, connects as root
ops/provision.sh <ip> --domain <host> --pubkey ~/.ssh/id_ed25519.pub --ssh-user deploy --apply   # every later run (root login is off)
ops/provision.sh <ip> --instance snarksm --mode mainnet --pubkey ~/.ssh/id_ed25519.pub --ssh-user deploy --apply   # a second instance (section 10)
```

What the remote script (`ops/remote-setup.sh`) does, in this order, and how to check each:

| Step | What | Check |
|---|---|---|
| packages | ufw, unattended-upgrades, sqlite3, age, jq, rsync, build tools, protobuf-compiler | `dpkg -l age sqlite3 jq` |
| users | `deploy` (admin, key only, sudo), `snarks` (service user, no shell, no password) | `id deploy snarks` |
| ssh | drop-in `/etc/ssh/sshd_config.d/00-snarks.conf`: no root, no passwords, `AllowUsers deploy`; `sshd -t` before reload | from a second terminal: `ssh deploy@<ip>` works and `ssh root@<ip>` is refused. **Do not close the first session until you have checked this** |
| firewall | `ufw`: deny incoming, allow 22/tcp and 443/tcp only | `sudo ufw status verbose` |
| updates | `unattended-upgrades` on, security origin, **no automatic reboot** | `sudo unattended-upgrade --dry-run -d \| tail` |
| hidepid | `/proc` mounted `hidepid=2,gid=proc`, logind in group `proc` (UNVERIFIED on 24.04; if logins break, remove the fstab line from the provider console). Hides the recipients' addresses that sit on `zcash-devtool`'s command line for the seconds a batch runs (audit O-5) | as `deploy`: `ps aux` shows only your processes |
| journald | persistent, 500 MB cap, 1 month | `journalctl --disk-usage` |
| time sync | `ops/timesync.sh`: keeps chrony if it already runs, otherwise installs and enables systemd-timesyncd, and waits up to a minute for the first synchronisation (the launch window's fee is read off this clock: `ops/MAINNET-RUNBOOK.md` G14). It only warns when the clock is still not synchronised, because the health check below fails every 5 minutes until it is | `ops/timesync.sh --check` (prints `System clock synchronized: yes`, exit 0) |
| bun | 1.3.9 from the GitHub release, sha256 checked against the release's `SHASUMS256.txt` (x64 `4680e80e...`, arm64 `a2c2862b...`, read 2026-10-01) | `/opt/snarks/bin/bun --version` |
| code | `git archive HEAD` into `/opt/snarks/repo`, `bun install --frozen-lockfile`; `engine/data` -> `/var/lib/snarks/data`, `engine/keys` -> `/var/lib/snarks/apikeys` | `ls -l /opt/snarks/repo/engine` |
| Caddy | official apt repo (commands from caddyserver.com/docs/install, 2026-10-01). The names live in `/etc/caddy/snarks-sites.env`; `ops/caddy-render.sh` renders them with `ops/templates/Caddyfile.site` into two validated variants and installs the live one (section 10). `--domain` (and `--test-host`) only seed that file when it does not exist yet | `curl -I https://<host>/` |
| zcash-devtool | `engine/scripts/build-devtool.sh` at commit `5a26ee8`, `--locked`, rust 1.97.1 via rustup. Takes about 5 minutes (measured on the Mac). **Linux build UNVERIFIED** | `/opt/snarks/bin/zcash-devtool --help`, `cat /opt/snarks/bin/zcash-devtool.sha256` |
| units | `snarks-api`, `snarks-keeper` (Restart=always), nightly backup timer, 5-minute health timer, logrotate | `systemctl list-timers 'snarks*'` |

The script does **not** start the keeper until the settings and keys exist (step 3).

### Certificate

Ports 80 and 443 are open. Caddy obtains the certificate from Let's Encrypt (verified on snarks.fun, 2026-10-04) and
redirects plain HTTP and `www.` to `https://<domain>`. If `journalctl -u caddy` shows the challenge failing, check that the
domain's A record points at this server first: an attempt made while DNS still pointed elsewhere is retried with a
backoff, and `sudo systemctl restart caddy` clears it.

## 2. Layout and permissions

| Path | Owner / mode | What |
|---|---|---|
| `/opt/snarks/repo` | deploy, 755 | the code (read-only for the services) |
| `/opt/snarks/web` | deploy, 755 | the static site Caddy serves |
| `/opt/snarks/bin/{bun,zcash-devtool}` | deploy, 755 | pinned binaries; the devtool sha256 is checked on every use (`ZCASH_DEVTOOL_SHA256`) |
| `/etc/snarks/engine.env` | root:snarks, **0640** | non-secret settings (copy of `ops/templates/engine.env.example`) |
| `/etc/snarks/secrets.env` | root:root, **0600** | `SOLANA_DEVNET_RPC` (the devnet instance's full RPC URL, section 12), `HELIUS_API_KEY`, optional `ALERT_WEBHOOK_URL`, optional `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. systemd reads it as root; the service user cannot open it |
| `/etc/snarks/keys/` | snarks, **0700**, files **0600** | keeper keypair, age identities of the Zcash wallets. The API unit has `InaccessiblePaths=/etc/snarks/keys` (INV-17 enforced by the kernel as well as by the import-graph test) |
| `/var/lib/snarks/data/` | snarks, 0770 | the SQLite database, `PAUSED`, `keeper-health.log` |
| `/var/lib/snarks/zcash/{treasury,funding}/` | snarks, 0700 | zcash-devtool wallets (their `keys.toml` is the age-encrypted seed) |
| `/var/lib/snarks/apikeys/` | snarks, 0700 | only the devnet faucet key (the API signs faucet mints with it; it holds test funds only) |
| `/var/lib/snarks/public/{i,m}/` | snarks:caddy, setgid, **2750**, files **0640** | coin images (`i/`, named by the hash of their bytes) and each coin's metadata JSON (`m/`), written by the API, served by Caddy (section 11). Caddy reaches them through `/var/lib/snarks` by one ACL entry (`u:caddy:--x`), which gives it nothing else in there |
| `/var/backups/snarks/` | snarks, 0770 | encrypted nightly archives, 14 days |

Secrets never go in a unit file, the repo, a command line or a log. The engine masks `api-key=` values and the literal
key value in everything it prints, in the keeper health log and in stored alerts (`src/util/redact.ts`, `test/devnet-wiring.test.ts`).

## 3. Settings and keys

Run as `deploy` (`ssh deploy@<ip>`):

```bash
sudoedit /etc/snarks/engine.env     # fill the blanks (values come from engine/data/devnet.vars on the Mac, see step 4)
sudoedit /etc/snarks/secrets.env    # HELIUS_API_KEY=...   (paste it; do not echo it)
sudo systemctl restart snarks-api snarks-keeper
```

Mainnet is not a second set of values in this instance. It is the instance `snarksm` (section 10): its settings are
`ops/templates/engine.env.mainnet.example` and the table in `ops/MAINNET-RUNBOOK.md` section 2 (`SOLANA_MAINNET_RPC` in its
`secrets.env`, `DBC_CONFIG_ID`, `FEE_CLAIMER_PUBKEY`, `SQUADS_MULTISIG`, `TREASURY_*`, and none of `DBC_FEE_BPS` /
`DBC_INITIAL_MCAP_ZEC` / `DBC_MIGRATION_MCAP_ZEC`: the engine refuses to start with them). Start its keeper a few hours before
the first epoch (holder samples). Follow `ai/plan.md` section 4 and the S3 go/no-go; this file does not replace them.

## 4. Move the devnet setup from the Mac to the server

Do this once, **with the Mac side stopped** (two copies of one Zcash wallet or one keeper key running at once will double-spend notes or race claims):

```bash
# on the Mac
cd ~/Projects/snarks-launchpad/engine
pkill -f "scripts/(api|keeper)"                       # stop the devnet API and keeper
sqlite3 data/devnet.sqlite ".backup '/tmp/devnet.sqlite'"
rsync -a /tmp/devnet.sqlite deploy@<ip>:/tmp/
rsync -a data/zcash-testnet/treasury/ deploy@<ip>:/tmp/treasury/
rsync -a keys/keeper-devnet.json keys/faucet-devnet.json data/zcash-testnet/treasury.identity.age deploy@<ip>:/tmp/keys-in/
# the Zcash "funding" wallet that pays the simulated swap (devnet only) is probe/zcash-batch/work/wallets-live/test + test.identity.age:
rsync -a ../probe/zcash-batch/work/wallets-live/test/ deploy@<ip>:/tmp/funding/
rsync -a ../probe/zcash-batch/work/wallets-live/test.identity.age deploy@<ip>:/tmp/keys-in/funding.identity.age

# on the server (as deploy)
sudo install -o snarks -g snarks -m 660 /tmp/devnet.sqlite /var/lib/snarks/data/devnet.sqlite
sudo cp -a /tmp/treasury /var/lib/snarks/zcash/treasury && sudo cp -a /tmp/funding /var/lib/snarks/zcash/funding
sudo install -o snarks -g snarks -m 600 /tmp/keys-in/keeper-devnet.json /etc/snarks/keys/
sudo install -o snarks -g snarks -m 600 /tmp/keys-in/treasury.identity.age /tmp/keys-in/funding.identity.age /etc/snarks/keys/
sudo install -o snarks -g snarks -m 600 /tmp/keys-in/faucet-devnet.json /var/lib/snarks/apikeys/
sudo chown -R snarks:snarks /var/lib/snarks/zcash && sudo chmod -R go-rwx /var/lib/snarks/zcash
sudo shred -u /tmp/keys-in/* /tmp/devnet.sqlite; sudo rm -rf /tmp/treasury /tmp/funding /tmp/keys-in
```

Then copy the public values from `engine/data/devnet.vars` into `/etc/snarks/engine.env` with the **server paths** from the
template (`DEVNET_QUOTE_MINT`, `SQUADS_MULTISIG`, `FEE_CLAIMER_PUBKEY`, `DBC_CONFIG_ID`, `TREASURY_ZCASH_ADDRESS`,
`ZCASH_DEVTOOL_SHA256` = the **server's** `/opt/snarks/bin/zcash-devtool.sha256` value, because a rebuild gives a different checksum).
The stand-in owner key (`keys/devnet-owner.json`) stays on the Mac: the owner approves claims from there (`scripts/squads-proposals.ts`
with `SQUADS_MULTISIG` and the devnet settings, pointed at the same cluster).

Check: `curl -s https://<host>/api/treasury` shows `"zcashNetwork":"test"` and a non-zero `treasuryZats`; `journalctl -u snarks-keeper -n 20` shows `started`.

## 5. Day-to-day

| Task | Command |
|---|---|
| Logs | `journalctl -u snarks-keeper -f`, `journalctl -u snarks-api -f`, `tail -f /var/lib/snarks/data/keeper-health.log` (rotated weekly, 8 kept) |
| Kill switch (stops all claims and payouts, nothing lost) | `sudo -u snarks touch /var/lib/snarks/data/PAUSED` (remove the file to resume; no restart) |
| Deploy new code | commit, rebuild the site, `ops/provision.sh <ip> --domain <host> --pubkey ... --ssh-user deploy --apply --skip-devtool-build` |
| Approve a Squads claim | on the Mac, never on the server: `engine/scripts/devnet.sh bun scripts/squads-proposals.ts list` then `approve <index> <owner key>`; it prints who would be paid, decoded from the stored message |
| Health | `systemctl list-timers 'snarks*'`; `sudo systemctl start snarks-health && journalctl -u snarks-health -n 3` |
| Devnet faucet (how many judge clicks are left) | `curl -s https://<host>/api/treasury \| jq .faucet` gives `{"available":true,"fillsLeft":N}`; refill the faucet key from faucet.solana.com while `fillsLeft` is above 0 |

## 6. Monitoring

- `ops/healthcheck.sh` (timer, every 5 minutes) fails when: the API does not answer `/api/treasury`, payouts are paused, an
  epoch needs attention, the keeper health log is older than 15 minutes (it logs a heartbeat every 10), the API or keeper
  unit is not active, the disk is over 85%, or the server's clock is not synchronised (`timedatectl show -p NTPSynchronized` is not `yes`, or
  `timedatectl` gives no answer: fix it with `sudo ops/timesync.sh`). A failure is a line in the journal and, when set in `secrets.env`, the
  same text to Telegram (`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, both needed: with one, the journal says `telegram not used`) and a
  POST of `{"content": "..."}` to `ALERT_WEBHOOK_URL` (a Discord-style webhook). Either or both may be set. Each answer is one journal line,
  `telegram answered HTTP <code>` or `alert webhook answered HTTP <code>`, never the address or the token (the bot token reaches `curl` on
  stdin, not on a command line).
- **The engine sends nothing itself**: its alerts (`rpc_budget`, `faucet_low`, a parked epoch, short holder samples, ...) are rows of the `alerts`
  table in its database and `ALERT` lines in its journal. The health check forwards them. Each run it opens the instance's database
  (`PAD_DB_FILE`) read-only, with `sqlite3 -readonly`, so it works while the API or the chain is down, and adds one line,
  `<instance> alert <kind>: <text>`, to its message for every open alert it has not sent before (the text as the engine stored it, already
  masked, cut at 300 characters; at most 4 lines a message, the rest follow at the next run). An alert alone sends a message but does not fail
  the check (a dry faucet is not an outage). What was sent is remembered in `/var/lib/<instance>/data/health-alerts-sent` (0600, the instance
  user's): an alert goes out once, not every 5 minutes; one that is resolved drops out of the file and, raised again, is sent again. A message no
  channel accepted (none set, or no 2xx answer) is not remembered and is tried again at the next run; if the file cannot be written the journal says
  `alert state not written` and the open alerts go out again every run. A database that is missing is no failure and no line; one that cannot be read
  puts `engine alerts not read` in the journal and is no failure either. The first run after this was deployed sends every alert that is open then.
- Telegram alerts, set up once. The owner makes the bot; the operator does the rest on the Mac:
  1. Owner: in Telegram open @BotFather, send `/newbot`, choose a name and a username, copy the token it gives.
  2. Owner: save the token on one line in `~/.config/snarks-pad/alerts.env` as `TELEGRAM_BOT_TOKEN=<token>`, then open the new bot and press Start.
  3. Operator: `ops/telegram-setup.sh`. It asks Telegram who has written to the bot; with exactly one private chat it appends
     `TELEGRAM_CHAT_ID=<id>` to `alerts.env` (kept 0600), prints `chat found: <first name>` (the owner's, check it), sends "SNARKS pad alerts
     are connected." and prints the HTTP status (200 is delivered). With no chat it prints `send your bot a message first (open it in Telegram,
     press Start)`; with two private chats it saves nothing (anyone who finds the bot's name can write to it): put the owner's number in by
     hand. Run it again any time to send another test message; a saved `TELEGRAM_CHAT_ID` is used as it is.
  4. Operator: `ops/push-secrets.sh snarks`, then `PAD_ENV_FILE=~/.config/snarks-pad/rpc-mainnet.env ops/push-secrets.sh snarksm` (section 10.2).
     The pair is checked for shape first (token `digits:30-50 characters`, chat number `-?5-20 digits`); a value of the wrong shape stops the push.
  5. Server: `ssh deploy@<ip> 'sudo systemctl start snarksm-health; sudo journalctl -u snarksm-health -n 5 --no-pager'`. Every `snarksm` unit is
     stopped until launch, so the check fails by itself, the owner's phone gets the message and the journal says `telegram answered HTTP 200`.
     (`snarks-health` on the healthy devnet instance sends nothing, it prints `ok`; never stop the devnet API to test.)
- That check runs on the server, so it cannot report the server being down. Add one external monitor (UptimeRobot free tier
  or similar) on `https://<host>/api/coins` with an alert to your phone.
- The API has no separate `/health` route; `/api/treasury` carries the fields above (`paused`, `epochsNeedingAttention`,
  `nextEpochAt`, `covered`) and, on devnet, `faucet: { available, fillsLeft }`: what the devnet faucet key's balance still buys.
- The keeper reads the faucet key's balance every 5 minutes on devnet and puts `faucetFillsLeft` on every health line. Below 10
  fills left it writes a `faucet_low` line to the health log, prints an `ALERT` line to the journal and keeps one stored alert
  (`faucet_low`, counted in `openAlerts`) open until the key is refilled; the alert names the key's address. The health check
  above does not fail on it (a dry faucet is not an outage) but sends it once as an alert line (the bullet above); `openAlerts` and
  `journalctl -u snarks-keeper | grep -i faucet` still show it. The keeper reads this at start: a keeper started before this existed shows none
  of it until it is restarted.
- RPC use is counted since 2026-10-06 (`engine/src/rpcUsage.ts`, `rpcBudget.ts`). The API and the keeper each count their calls per method and write them to the
  `rpc_usage` table once an hour, a second past the top of the UTC hour and again when they stop, and log one line, `rpc last hour: N calls, ~C credits (top: method n, ...)`
  (the first one after a start covers only the time since the start). Credits are Helius' weights: getProgramAccounts 10, every other call 1 (one constant, `RPC_CREDIT_WEIGHTS`).
  Read it: `sudo journalctl -u snarks-api -u snarks-keeper | grep "rpc last hour"`, or the table, per process and method for the last 24 hours:
  `sudo sqlite3 -readonly /var/lib/snarks/data/devnet.sqlite "select process, method, sum(calls), sum(failures) from rpc_usage where hour_utc >= strftime('%Y-%m-%dT%H:00:00.000Z','now','-24 hours') group by process, method order by sum(calls) desc"`.
  With `PAD_RPC_MONTHLY_CREDITS` set in `engine.env` the keeper projects the month once an hour (the last 24 hours of the table, all processes, times 30; low in the
  first day after a start) and raises a stored `rpc_budget` alert when the projection reaches 50% of that number and another at 80%, each at most once a day (an ALERT line in the
  keeper's journal, an `rpc_budget` line in the health log, `openAlerts`, and one line to Telegram or the webhook from the health check, section 6); a level the projection falls below is resolved. Unset = no check (the devnet instance runs without it; the
  mainnet instance has it, runbook G13). Websocket traffic and calls the guard refuses before they leave (breaker open, no pacing turn) are not counted.

## 7. Backups and the restore drill

What is saved nightly at 03:15 UTC (`ops/backup.sh`, 14 days kept): a consistent copy of every SQLite database, each Zcash
wallet's `data.sqlite` and `keys.toml` (the age-encrypted seed), every key file, and (since contract v2.7) the public files, `public/i` and
`public/m`: a coin's picture cannot be made again from anything else, and its on-chain address points at it. The archive is encrypted with
`age` to `BACKUP_AGE_RECIPIENT` (your public key); **the identity file is the only way to open it, keep it off the server and
in two places**. Set `BACKUP_REMOTE=user@host:/path/` to rsync each archive off the machine; without that, a dead disk takes the backups with it.

**Off-server copy without a remote (the owner's Mac is the second copy for now):** `ops/install-backup-pull.sh` installs a launchd job on the Mac that runs `ops/pull-backups.sh` at load and every 6 hours. For each instance (`SNARKS_INSTANCES`, default `snarks snarksm`) it starts a fresh backup on the server (`sudo systemctl start snarks-backup`, `snarksm-backup`), then rsyncs `/var/backups/snarks/` (`/var/backups/snarksm/`) (with `sudo rsync` on the server side, because that folder is readable only by `snarks`) into `backups-remote/` (0700, gitignored), keeps 30 days, and refuses a file that is not an age archive. The server holds no key to the Mac; the Mac pulls with the admin key. `BACKUP_REMOTE` stays empty. Log: `backups-remote/pull.log`. Stop it with `launchctl bootout gui/$(id -u)/com.snarks.backup-pull`. Limits: it only runs while the Mac is awake and online, and the Mac is the only other copy, so keep the identity file in a second place (G5).

Restore drill (run it now, then monthly; on your Mac with the pinned `zcash-devtool`):

```bash
scp deploy@<ip>:/var/backups/snarks/snarks-<latest>.tar.gz.age .
ops/restore-drill.sh snarks-<latest>.tar.gz.age ~/backup-age.txt /path/to/zcash-devtool
```

It decrypts, runs `PRAGMA integrity_check` on every database, counts the engine's rows and prints each restored Zcash wallet's
balance (a wallet that was never synced says "opens; never synced" instead). Last run (2026-10-01, a Mac, test data, devtool testnet wallet): `ok integrity` on both databases, 15 epochs / 7 opt-ins / 17 coins,
treasury wallet `Ironwood Spendable 0.01185000 TAZ`, `RESTORE DRILL OK`.

For the mainnet instance the archive is `snarksm-<latest>.tar.gz.age`, opened by the same identity. The drill puts the decrypted
keeper key and the wallet's age identity in a temp directory: on the Mac point `TMPDIR` at a RAM disk so they never reach the disk
(`hdiutil attach -nomount ram://131072`, `diskutil erasevolume HFS+ drill /dev/diskN`, `TMPDIR=/Volumes/drill ops/restore-drill.sh ...`,
then `hdiutil detach /dev/diskN -force`).

Full restore on a new server: step 1 (provision), then copy the decrypted `db/`, `zcash/`, `keys/`, `apikeys/`, `public/` folders to the paths in
step 2 exactly as in step 4 (`public/` goes to `/var/lib/<instance>/public`; run `ops/provision.sh` again afterwards, it puts the group and modes
back), fill `engine.env`, start. **Never run the old and the new server's keeper together.**

## 8. Known gaps (said plainly)

- `ops/remote-setup.sh` ran on this server in its old, single-instance form on 2026-10-03. The instance-aware form has run once, instance-only (`snarksm`, 2026-10-05, five times with fixes in between); its host-wide steps have not run in their new form, and the devnet instance has not been re-provisioned from the new templates (it was checked to render byte-identical to the files it runs). Expect to fix something the first time it runs for the devnet instance.
- The recipients' unified addresses are visible in `ps` for the seconds a batch runs; `hidepid=2` and the dedicated user are the mitigation (audit O-5).
- `/i` has no byte budget (S4-06, accepted 2026-10-05): one address may upload 10 pictures a minute of up to 5 MB, which is up to 72 GB a day, and the clean-up keeps a picture no coin uses for 24 hours; a GIF is stored as sent, so one changed byte makes a new file. The brakes today are the per-address limit and the health check's 85% disk alert (every 5 minutes); the fix is a byte budget on `/i`, not built. Free disk on the devnet box on 2026-10-05: 111 GB.
- A client that stops reading a trades stream without closing it keeps one of the 400 stream places for up to 15 minutes (4 per address): Bun 1.3.9 gives a response stream no backpressure to read, so the engine cannot tell it from a slow reader (`ai/api-contract.md`, "Trades: the tape").
- Zcash resume after a crash between sending a batch and recording it is wired for regtest only (`src/epoch/engine.ts`, `resumePendingShieldedPayouts`): outside local mode a row left `pending` waits for a person. Check `epochsNeedingAttention` (it is in the health check).
- Multi-chunk shielded payouts (more than 350 recipients) are not wired outside regtest; the engine stops with an error rather than risk spending unconfirmed change.
- Helius devnet airdrops returned HTTP 500 on 2026-10-01 and the public faucet was rate-limited; the devnet faucet therefore pays `PAD_FAUCET_SOL` (default 0.02 SOL: a judge session needs well under 0.01) from its own balance and keeps `PAD_FAUCET_MIN_RESERVE_SOL` (default 0.01) back. Until 2026-10-04 it paid 0.1 and kept 0.05, and a key holding 0.059 SOL answered `faucet_unavailable` to every click. Refill the key from faucet.solana.com before `GET /api/treasury` shows `faucet.fillsLeft` under 10.

## 9. Server record: devnet deployment of 2026-10-03

What was copied from the Mac, by role (no values here). Each file went over `scp`/`rsync` into a 0700 directory in
`/tmp`, was installed with `install -m 600`, and the `/tmp` copies were shredded.

| Source on the Mac (role) | On the server | Owner, mode |
|---|---|---|
| the private RPC env file (`~/.config/snarks-pad/rpc.env`, one line: the Helius key) | `/etc/snarks/secrets.env` | root:root 0600 |
| `engine/data/devnet.sqlite` (consistent `.backup` copy) | `/var/lib/snarks/data/devnet.sqlite` | snarks 0660 |
| `engine/keys/keeper-devnet.json` (TEST-ONLY devnet keeper, a Squads member) | `/etc/snarks/keys/` | snarks 0600 |
| `engine/keys/devnet-owner.json` (TEST-ONLY stand-in owner, the second Squads member) | `/etc/snarks/keys/` | snarks 0600 |
| `engine/keys/faucet-devnet.json` (TEST-ONLY faucet, mint authority of the stand-in ZEC) | `/var/lib/snarks/apikeys/` | snarks 0600 |
| `engine/data/zcash-testnet/treasury/` + `treasury.identity.age` (Zcash TESTNET treasury) | `/var/lib/snarks/zcash/treasury/`, `/etc/snarks/keys/` | snarks 0700 / 0600 |
| `probe/zcash-batch/work/wallets-live/test/` + `test.identity.age` (Zcash TESTNET funding wallet of the simulated swap) | `/var/lib/snarks/zcash/funding/`, `/etc/snarks/keys/funding.identity.age` | snarks 0700 / 0600 |

Not copied, on purpose: any mainnet key, `wallets-live/main`, `wallets-live/p1recv`, the mainnet probe keeper, and
`engine/keys/devnet-backup.json` (the third Squads member, not needed to reach 2 of 3).

Differences from the steps above:
- The stand-in owner key is on the server (devnet only), because the server approves its own devnet claims
  (`DEVNET_OWNER_KEYPAIR` in `engine.env`; `scripts/devnet-epoch.ts` and the soak use it). On mainnet the owner still approves from
  their own device and no owner key is ever on the server.
- `engine.env` came from the template, filled from `engine/data/devnet.vars` (public values only), with the server's
  devtool checksum and the backup recipient. The backup identity was made on the Mac (`~/.config/snarks-pad/backup-age.txt`, 0600)
  and is not on the server.
- The site is built with `VITE_API_BASE=/api` (same origin), so it works under any hostname. Caddy on the server serves
  `snarks.fun` and `38-49-215-61.sslip.io` (the second name was added by hand to `/etc/caddy/Caddyfile` while `snarks.fun`
  did not point at the server; the template has one name).
- `ops/svc-run.sh` runs one-off engine commands with the units' environment as `snarks`, so nobody sources `secrets.env` in a shell.
- The restore drill ran on the server, with the identity piped on stdin (never written to the server's disk):
  `ssh deploy@<ip> 'sudo bash /opt/snarks/repo/ops/restore-drill.sh /var/backups/snarks/<archive> /dev/stdin' < ~/.config/snarks-pad/backup-age.txt`.
  Result 2026-10-03 17:37 UTC: integrity ok on the pad DB and both wallets, 10 epochs / 7 opt-ins / 13 coins,
  funding 0.91124180 TAZ, treasury 0.01211102 TAZ (Ironwood, spendable), 4 key files, `RESTORE DRILL OK`.
- The backup and health timers were enabled but not started by the first provision run (the start happens only on a run
  that finds the settings filled); started by hand. `ops/healthcheck.sh` answered `snarks health: ok`.
- Devnet SOL: the public and Helius devnet airdrops refused (429 / 500) on 2026-10-03. The faucet key held about 0.16 SOL
  after the checks, one judge click (0.1 SOL) at a time; refill it from faucet.solana.com.

- 2026-10-04: redeployed `67d34a5` (S3 fixes) by hand, not through `provision.sh`: that script rewrites `/etc/caddy/Caddyfile` from the one-name template and would drop `snarks.fun` / the sslip name. Update path used: `git archive HEAD engine web ops` (web built with `VITE_API=real VITE_API_BASE=/api`), extract over `/opt/snarks/repo`, `bun install --frozen-lockfile`, replace `/opt/snarks/web`, `systemctl restart snarks-api snarks-keeper`; Caddy untouched. The `engine/data` and `engine/keys` symlinks survive it.
- 2026-10-04 (later): the faucet resized and watched, deployed from `454571d` by the same update path (`git archive` of engine, web and ops over `/opt/snarks/repo`, `bun install --frozen-lockfile` with no changes, the site built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` and rsynced over `/opt/snarks/web`, `systemctl restart snarks-api`; the served bundle was byte-identical to the build and named the devnet RPC, not a local one). **The keeper was not restarted**, so its faucet watch (`faucetFillsLeft` on the health lines, the `faucet_low` line and alert) starts with its next restart; the API half is live. After it: `GET /api/treasury` showed `faucet: { available: true, fillsLeft: 2 }` for a key holding about 0.058 SOL, `web/qa/live-check.cjs` passed 14 of 14 (a fill of 0.02 SOL and 5 ZEC, then a confirmed buy of a curve coin with 0.5 test ZEC), and `snarks health: ok`. Before the deploy the same check printed `HTTP 503 faucet_unavailable` against the unchanged site. Rollback: the same steps with `7cb1fed`.
- 2026-10-04 (evening): contract v2.5 (the explore data and `GET /stats`) deployed from `7cdb0a9`, **engine only**: `git archive 7cdb0a9 engine` extracted over `/opt/snarks/repo` (the `engine/data` and `engine/keys` symlinks survived), `bun install --frozen-lockfile` (no changes), `sudo systemctl restart snarks-api`. The keeper and the static site were not touched by this deploy (keeper pid and start time unchanged; before it, the files `api.ts`, `db.ts` and `dbc/read.ts` on the server were byte-identical to the previous commit's). The API created the new `trades(at)` index on its first start. Checked on https://snarks.fun/api: `/coins?sort=volume` carries the five new fields (TIER6 100,000,000 zats over 2 trades, +1720 bps; TIER2 50,000,000, +582 bps; SNARKS no trade in 24 h), recomputed from the server's own trade rows (volume exact, price change to the basis point); `/stats` answers coins 3, graduated 0, volume 150,000,000, paid 448,306,107 (Solana) and 3,187,040 (shielded), opt-ins 7, and the paid totals equal the sums over `/epochs` (35 epochs); with `?all=1` it counts the 13 coins. `holders` there are the keeper's newest samples (8, 3 and 4, an hour old, equal to the sample rows). A bad `sort`, `stage`, `limit`, `offset` or `q` answers 400 with its field; `snarks health: ok`. Rollback: the same steps with `d31ab37` (the new files stay on disk, unused).
- 2026-10-04 (night): contract v2.6 (the trader panel data, the live trades stream, per-wallet rewards, the memo check and `epochs.csv`) deployed from `8d39b88`, **engine only**: `git archive 8d39b88 engine` extracted over `/opt/snarks/repo` (the `engine/data` and `engine/keys` symlinks survived), `bun install --frozen-lockfile` (no changes), `sudo systemctl restart snarks-api` at 19:25 UTC. The keeper (pid 104651, started 12:15:31 UTC, unchanged after) and the static site were not touched. Before it, `api.ts`, `db.ts`, `dbc/read.ts` and `dbc/trade.ts` on the server were byte-identical to `7cdb0a9`; after it, `api.ts`, `api/traderRoutes.ts` and `dbc/cpAmm.ts` match `8d39b88`. The API created the `trades(mint, at)` and `payouts(wallet)` indexes on its first start and logged no error since. Checked on https://snarks.fun/api against the three coins on the board (SNARKS, TIER6, TIER2, all on the curve): `quote` buy and sell equal the quote `trade-tx` builds for the same trade (a 10,000,000-zat buy of SNARKS is refused by both with `bad_amount`: its curve is 99.5% full; 0.1, 1 and 3 million zats equal); `pot.accruedZats` equals the pool's own partner fee counter read from the public devnet RPC (SNARKS 0, TIER6 816,000, TIER2 400,000); `fixed` equals the config, mint and Squads accounts read from the chain (fee claimer `squads_vault`, 2 of 3, no time lock, no config authority; creator share 0, 6,640 and 4,000 bps; the token metadata's update authority is null on chain as the answer says) and every `source` account exists, which also shows the API has `SQUADS_MULTISIG` set; `holders` answered from the keeper's sample first and from the chain a few seconds later (8 holders, the same count as `Coin.holders`, the creator row tagged `dev`, 4 opted in); `GET /epochs.csv` equals `GET /epochs` cell by cell for all 35 rounds; `/rewards/:wallet` for a wallet the snapshot paid (25 rounds) lists the snapshot's shares and only signatures `/epochs` lists; `verify-memo` matches a real round's memo with its transaction id, rejects a wrong id, and names a round with no shielded batch without matching it; 30 hostile requests gave no 5xx; on the server itself (loopback, 200 requests per route, 8 at a time) every new route's p95 was 3.3 to 5.9 ms with no non-200 (the one cold request per cache window waits for the chain: up to 637 ms for a quote). Through Caddy the stream sent `retry: 3000` after 0.67 s (TLS included), its 15-second comment arrived at 15.0 s, no `content-encoding`, `Last-Event-ID: 0` replayed the 25 recorded trades in order, the fifth stream from one address was `429` with `retry-after: 5` (a client-supplied `X-Forwarded-For` bought no extra budget) and closing a stream freed its slot. **Not observed live:** a NEW trade arriving on an open stream through Caddy (no trade could be made: the devnet faucet is dry); the same path (a trade recorded by one process reaching the stream of another) passes locally in the e2e. A stream's slot is freed when the server sees the connection close: a browser closing the tab does it, a client that silently vanishes holds its slot until the stream's 15 minutes end.
- The stand-in owner key stays on the server on purpose: `scripts/devnet-epoch.ts` approves the Squads claim with it, and the keeper alone is 1 of the 2 required signatures. It is removed at the mainnet deploy (runbook G7).
- 2026-10-05: the ops kit became instance-aware (section 10). The devnet instance was not redeployed or restarted: its API and keeper processes, unit files, settings, keys and code tree were compared before and after and are unchanged (the unit files render byte-identical from the new templates). Two things on the box changed for it: `/etc/caddy/Caddyfile` is now rendered from `/etc/caddy/snarks-sites.env` and also answers to `test.snarks.fun` (the old file is kept as `Caddyfile.bak-<time>`; the template-overwrites-the-hand-edit hazard of the 2026-10-04 entry is gone), and `snarks.fun`'s judge path passed 14 of 14 after it.

- 2026-10-05 (night): contract v2.7 (a coin's picture from the creator's device, its links, and its metadata address) deployed from `513e690` to the devnet instance `snarks` only; the mainnet instance `snarksm` was not touched (its units stay stopped). By hand, in this order, as the earlier updates were: (1) a rollback copy of the code then deployed (`/home/deploy/snarks-repo-before-v2.7.tgz`: engine and ops without node_modules, data or keys); (2) `sudo apt-get install -y acl` (the box had no `setfacl`); (3) `git archive 513e690 engine web ops` extracted over `/opt/snarks/repo` (the `engine/data` and `engine/keys` symlinks survived) and `bun install --frozen-lockfile`, which added `sharp@0.35.5` (8 packages, the `@img/sharp-linux-x64` and libvips builds); (4) sharp checked as the service user before the restart: sharp 0.35.5, libvips 8.18.7, x64, a PNG, a JPEG and a WEBP encoded; (5) the public directories and the ACL, with the commands of `ops/remote-setup.sh`: `/var/lib/snarks/public/{i,m}` snarks:caddy 2750, `setfacl -m u:caddy:--x /var/lib/snarks`; (6) `PUBLIC_DIR=/var/lib/snarks/public` and `PUBLIC_BASE_URL=https://snarks.fun` added to `/etc/snarks/engine.env` with the kit's own `instance_fill_env` (owner and mode unchanged: root:snarks 0640); (7) `sudo systemctl restart snarks-api` at 02:40 UTC (the API wrote `placeholder.png` into `public/i/` on start); the keeper was not restarted and keeps running its older code in memory, which the added `coins.socials` column does not disturb; (8) Caddy: `caddy-render.sh --variants-only` rendered and validated both variants with the server's own Caddy, `diff /etc/caddy/Caddyfile /etc/caddy/Caddyfile.live-snarks` showed exactly the two new `handle /i/*` and `handle /m/*` blocks, then `caddy-render.sh --reload` installed it (the old file is `Caddyfile.bak-1791168071`); (9) the site built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` and synced with `sudo rsync` (`/opt/snarks/web` is root-owned: a plain rsync as `deploy` fails with permission denied) followed by `chown -R root:root /opt/snarks/web`; the served `index-BO04EuAA.js` is byte-identical to the build and names the devnet RPC. Checks after: `sudo -u caddy cat .../public/i/placeholder.png` reads, `sudo -u caddy ls /var/lib/snarks/data` and `cat .../devnet.sqlite` are Permission denied; `curl -sI https://snarks.fun/i/placeholder.png` answers 200, `image/png`, `cache-control: public, max-age=31536000, immutable`, `x-content-type-options: nosniff`, `access-control-allow-origin: *`. The proof is `web/qa/LIVE-LAUNCH-RESULT.txt`: one coin launched through the live page by a test wallet, 21 of 21 checks (mint `CV1g5Mf9hHCg4ZtVsVrHDW54bSMFya1rsETXBG6jQQx7`; its on-chain `uri` is `https://snarks.fun/m/CV1g5Mf9hHCg4ZtVsVrHDW54bSMFya1rsETXBG6jQQx7.json`, which names the picture `https://snarks.fun/i/3930303783378efa1ca70dfc.jpg` and the three links; Solana Explorer on devnet shows the coin with its picture, `design/review-2026-10-05/explorer-solana-devnet-token.png`; Solscan answered the headless browser with a Cloudflare bot check, so it was not read there). `web/qa/live-check.cjs` ran after it: 14 of 14. This coin's address points at `snarks.fun` and will point at the mainnet files after the launch-day switch: it is a test coin (section 11).

- 2026-10-05 (late): the site only, deployed from `47e6b66` to the devnet instance `snarks`. What changed on the page: an unknown value is the en dash (the em dash was the one finding of `design-check.sh` on the live site), and a coin with no trade in 24 hours (the engine's `priceChange24hBps: null`) reads `0.0%` in the muted ink. The engine, the keeper, Caddy and the mainnet instance `snarksm` were not touched and nothing was restarted. By hand: `npm ci`; the site built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` (the settings of the bundle it replaces: the `https://<domain>/api` of section 0 would pin the API host into the build); a rollback copy of the live folder on the server, `/home/deploy/snarks-web-before-dash-fix.tgz` (it holds `web/`: `sudo tar -xzf` it with `-C /opt/snarks` to go back); then `rsync -rl -c --no-owner --no-group --chmod=D755,F644 --delete-after --rsync-path="sudo rsync"` of `web/dist/` into `/opt/snarks/web/` (a dry run first showed three changes: `index.html`, the new `assets/index-pQtMTAYs.js`, and the removal of `assets/index-BO04EuAA.js`) and `sudo chown -R root:root /opt/snarks/web`. The served `index-pQtMTAYs.js` is byte-identical to the build (sha256 `d1862ffa...`), names the devnet RPC and no local one, holds `0.0%` once and no em dash; the old bundle answers 404. Checks after: `design-check.sh . https://snarks.fun/` exits 0 (`design/review-2026-10-05/design-check-live-snarks.fun-after-en-dash.txt`; one warning, S9 label-sprawl, which does not fail the gate) and `web/qa/live-check.cjs` passed 14 of 14 (a fill of 0.02 SOL and 5 ZEC, then a confirmed buy of `$TIER6` with 0.5 test ZEC). Before the deploy the built site was rendered against the live API read-only (headless Chrome, light and dark, grid and list): `$SNARKS` read `0.0%` in the muted ink, the two coins with trades kept their signed percent in plain ink, and with the field removed from the answer every card read the en dash.

- 2026-10-05 (D-3, the launch window): contract v2.8 deployed from `dd27035` to the devnet instance `snarks` only; the mainnet instance `snarksm` was not touched (its units stay stopped). By hand, in this order: (1) rollback copies in `/home/deploy`: `devnet-before-d3.sqlite` (the pad database: 14 coins, 5 configs, integrity ok), `snarks-repo-before-d3.tgz`, `snarks-web-before-d3.tgz`; (2) `git archive dd27035 engine web ops` extracted over `/opt/snarks/repo` (the `engine/data` and `engine/keys` symlinks survived) and `bun install --frozen-lockfile` (no changes); (3) the five window configs created on devnet with `sudo /opt/snarks/repo/ops/svc-run.sh bun scripts/config-create.ts --multisig 3uCTCpiuqSXMCKVGR1Lfo6ZhZhB3vJ4JeEwQSo4yPqkK --tier <bps> --i-understand-this-creates-a-permanent-config` (a dry run first; ids and creation signatures in `probe/fee-scheduler/results/d3-devnet-configs.json`; `scripts/review-configs.ts` read them back, 5 of 5, 0 mismatches); (4) `DBC_CONFIG_ID` in `/etc/snarks/engine.env` set to the new 1% config with the kit's own `instance_set_env` (the new engine refuses a flat-fee config as the pinned one) and `snarks-api` and `snarks-keeper` restarted together at 05:30 UTC; (5) the site built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` and rsynced as in the entry above (the dry run showed the new `assets/index-DbU2OjM-.js` and `index-BCs3n2I4.css`, the old two removed); the served bundle is byte-identical to the build (sha256 `e1959c659d0bbc73...`), holds "Launch window", and the old bundle answers 404; (6) the showcase relaunched through the live API (`scripts/devnet-showcase.ts`), `PAD_FEATURED_MINTS` set to its three mints with `instance_set_env`, `snarks-api` restarted at 05:34 UTC (the board lists TIER6, TIER2, SNARKS). To go back: put `devnet-before-d3.sqlite` and the two archives back and set `DBC_CONFIG_ID` to `6FQQ8JoGxkuAfZ6L1nvj3QS6HSt9TDS1eYefQzDTdf8e` and `PAD_FEATURED_MINTS` to the old three (`B85n7JnFHoVKuNcQhTxEt4qpAdeFGLFGCZWFamiQ8ccm,4rTP1STwsKGN5DPw8juxkFT1P5S26Uyg9pFb18Ps9fgV,276jXBA18jyMwD51gqx9PUyLYD8f8DQn9ywuQ6GSALhx`); the older v2.7 engine would not read the new 1% config as a launchable tier.
- 2026-10-05 (D-3, an RPC cap): at about 05:44 UTC the RPC provider answered every call from this server (and from the Mac) with `429 Too Many Requests: max usage reached`. Effect on the live pad: `GET /api/coins` and `GET /api/coins/:mint` (everything that reads the chain) answered 502 after about 20 s; `/api/tiers`, `/api/treasury` and the static site kept working. The cap is the provider's, on the key in `secrets.env`; whether it is the plan's monthly credits or another limit this record does not know (the provider's dashboard says). The public devnet endpoint is **not** a fallback for this pad: it refuses `getProgramAccounts` on Token-2022 (error -32010, "excluded from account secondary indexes": the holder counts, and the epoch's holder reads, use it) and it rate-limited the pad's own calls (429) within a minute. A trial of `SOLANA_DEVNET_RPC=https://api.devnet.solana.com` (05:47 UTC) was undone at 05:50 UTC: the setting is empty again (`SOLANA_DEVNET_RPC=`, which the engine reads as "not set"), so the provider key is used as before. The fix is the key's owner's: raise or renew the plan, or put another key into `/etc/snarks/secrets.env` (`ops/push-secrets.sh`), then `sudo systemctl restart snarks-api snarks-keeper`. Burst scripts (`scripts/devnet-window-proof.ts` samples the chain every 150 ms; the render scripts launch a coin per try) spend the same key: run them sparingly.
- 2026-10-05 (v2.8.1, a chain that cannot be read): the fix for the hang behind the RPC cap above, deployed from `cacc663` to the devnet instance `snarks` only; the mainnet instance `snarksm` was not touched (its units were inactive before and after). The cap itself is unchanged and still the key owner's to fix (entry above). What the deploy changes on the live pad: the coin list and the coin pages answer from the database while the key is capped, the routes that need the chain answer `503 chain_unavailable` at once, the API and keeper stop retrying every call (ai/api-contract.md "Changes in v2.8.1"), and the site shows the en dash for the numbers the engine could not read. By hand, in this order: (1) rollback copies in `/home/deploy`: `devnet-before-v281.sqlite` (an sqlite `.backup`: integrity ok, 40 coins, 10 configs; mode 0600, it holds opt-in addresses), `snarks-repo-before-v281.tgz` (engine, web and ops without node_modules, data or keys), `snarks-web-before-v281.tgz`; (2) `git archive cacc663 engine web` extracted over `/opt/snarks/repo` as `deploy` (the `engine/data` and `engine/keys` symlinks survived) and `bun install --frozen-lockfile` (no changes); `src/rpcGuard.ts`, `src/dbc/read.ts` and `src/scheduler.ts` on the server have the commit's sha256; (3) `sudo systemctl restart snarks-api snarks-keeper` at 08:11:08 UTC (the API adds the two new `coins` columns, `feeSchedule` and `activationPoint`, on start); (4) the site built after `npm ci` with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` and synced with the rsync of the 2026-10-05 (late) entry (dry run first: `index.html`, the new `assets/index-B05Dy_5q.js`, the removal of `assets/index-DbU2OjM-.js`), then `chown -R root:root /opt/snarks/web`; the served bundle is byte-identical to the build (sha256 `55aa3f0948ced809...`) and the old one answers 404. Checks, with the key still answering `429 max usage reached`: before the deploy (07:58 UTC) `GET /api/coins` answered 502 after 13.0 s and the API had logged 2,728 "Retrying after" lines in 10 minutes; after it (08:11 to 08:12 UTC, curl from the Mac, so about 0.6 s of each time is the network) `GET /api/coins` 200 in 0.70, 0.77 and 1.24 s, `GET /api/coins/EU2XTAhJGDKNBbSQZ4dQ7K3nNDR3Sjkxeh5nt3ZbK3KR/quote?side=buy&amount=1000000` `503 {"error":"chain_unavailable"}` in 0.69 and 0.75 s, the $SNARKS coin page 200 in 0.80 s, `/stats`, `/tiers`, `/epochs`, `/trades` and `/rewards/<wallet>` 200 in 0.7 to 1.1 s; the API journal since the restart has 0 "Retrying after" lines and one `circuit breaker open` line, the keeper journal 0, and `keeper-health.log` one `chain_unavailable` line (08:11:08 UTC, `retryInMs` 30000). Headless Chrome on https://snarks.fun (home and the $SNARKS page, 1440 light and 390 dark): no page errors, no "NaN", price, market cap and holders read the en dash; the only console errors are the 503s of the chain routes. Expected while the key is capped: the three featured coins have no `priceZec`, `marketCapZec`, `curveProgress` or `launchWindow` in the answers (they were launched before v2.8.1 and the chain has not been read since the restart) and `holders` is null (no keeper sample for them yet); the first chain read after the key answers again should fill them in and store the window facts on the coins' rows (tested on the local chain, `test/launch-window-live.test.ts`; not yet seen on devnet, where the key is still capped). To go back: `tar -xzf snarks-repo-before-v281.tgz -C /opt/snarks/repo` and `sudo tar -xzf snarks-web-before-v281.tgz -C /opt/snarks`, then restart both units; the two new columns can stay (the older engine never reads them).
- 2026-10-05 (QuickNode devnet RPC): the RPC cap of the two entries above answered by putting a second provider's endpoint on the devnet instance `snarks` only; the mainnet instance `snarksm` was not touched (its units were inactive before and after). Engine and ops from `27475bd` (save points `589137b`: the full-URL setting, host-only startup lines, masking of a key kept in the URL's path; `72d8b34`: RPC pacing; `27475bd`: a monotonic clock for the guard). By hand, in this order: (1) a rollback copy in `/home/deploy`, `snarks-repo-before-quicknode.tgz` (engine and ops without node_modules, data or keys; the files it holds were byte-identical to `4b7bbcb`); the pad database is not touched by this change, so it got no copy; (2) `ops/push-secrets.sh snarks` on the Mac with the owner's `rpc-quicknode.env`: `/etc/snarks/secrets.env` went from `HELIUS_API_KEY` alone to `SOLANA_DEVNET_RPC`, `HELIUS_API_KEY` and `ALERT_WEBHOOK_URL` (empty), root:root 0600, and the script printed the three names with `<set>` or `<empty>` and nothing else; (3) `git archive 589137b engine ops` extracted over `/opt/snarks/repo` (the `engine/data` and `engine/keys` symlinks survived), `bun install --frozen-lockfile` (no changes), `sudo systemctl restart snarks-api snarks-keeper` at 12:22:35 UTC; (4) what that first restart showed, kept here because it is why pacing exists: the API logged its startup line with the new host and nothing else, and `GET /api/coins` priced the three board coins again; the keeper's first tick took a due holder sample (none could be taken while the chain was unreadable) over the 40 launched coins one after the other, QuickNode answered `429 15/second request limit reached`, the keeper's circuit breaker opened and 36 of the 40 coins were skipped (a sample counts as taken even when its reads fail, `takeDueSamples`: ai/progress.md "Needs your call"); (5) `PAD_RPC_MAX_PER_SECOND=7` and `PAD_RPC_SCAN_MAX_PER_SECOND=1` into `engine.env` with the kit's own `instance_set_env` (owner and mode unchanged, root:snarks 0640), `72d8b34` extracted the same way, restart at 12:28:24 UTC; (6) `27475bd` the same way, restart at 12:39:09 UTC: the state checked below. Checks on that state: both units' startup lines name the new host (a `*.solana-devnet.quiknode.pro` name) and nothing else of the URL; their journals since the restart hold 0 lines with `429`, `rate_limited`, `circuit breaker`, `request limit`, `unavailable`, `failed` or `error`; `GET /api/coins/<mint>/quote?side=buy&amount=1000000` and the same with `side=sell` answered 200 for all three coins on the board in 0.7 to 1.6 s from the Mac (about 0.7 s of each is the network), and `/coins`, `/coins/<mint>`, `pot`, `fixed`, `tiers`, `stats` and `treasury` answered 200; `holders` of $SNARKS answered `source: chain` with an `asOf` seconds old (5 holders, the pool's vault 48.78%); the keeper's holder read (`readCurrentHolders`, the function a sample calls) run once as the service user over the 40 launched coins with `ops/svc-run.sh`, read-only: 40 read, 0 failed, 80 holders in all, 39.1 s (the paced scans, one a second), no 429; a websocket slot subscription through the engine's own connection (the wss address web3.js derives from the URL), run once the same way, delivered a slot notification after 345 ms; `web/qa/live-check.cjs` 14 of 14 (a fill of 0.02 SOL and 5 ZEC, whose confirmation runs over that websocket, then a confirmed buy of `$TIER6` with 0.5 test ZEC; the 0.018 SOL left in the test wallet went back to the faucet key); `design-check.sh . https://snarks.fun/` exit 0 (`design/review-2026-10-05/design-check-live-snarks.fun-after-quicknode.txt`). The URL stayed in the pipe: its token and the whole URL were counted, never printed, in this Mac's repo, its new commits, the scratch folder and the shell history, and on the server in 129,491 journal lines, the Caddy logs, the keeper health log, the pad database, `/opt/snarks`, `/etc/snarks` (except `secrets.env`), `/tmp`, `/var/tmp`, `/home/deploy` and the process list: 0 matches everywhere, and the one line that holds it is in `secrets.env`. Not proven: an epoch on the new endpoint (the next is due 2026-10-06 05:42 UTC; its claim-time holder reads are the same paced scans), the Squads claim and the DAMM migration paths (they confirm over the same websocket; neither ran), and what a day costs in credits (the QuickNode dashboard counts it; ai/progress.md asks for the daily numbers). To go back: `tar -xzf /home/deploy/snarks-repo-before-quicknode.tgz -C /opt/snarks/repo`, delete the two `PAD_RPC_*` lines from `engine.env` (the older code ignores them), run `RPC_URL_FILE=/nonexistent ops/push-secrets.sh snarks` (the Helius key; from this Mac it still answered `429 max usage reached` at 12:46 UTC, four calls of five), restart both units. Section 12 says how the endpoint is managed from here.
- 2026-10-05 (S4 fixes, contract v2.8.2): the fixes of the S4 review (`audit/S4-DIFFERENTIAL-REVIEW.md`, "Status after fixes") deployed from `bca9b6b` to the devnet instance `snarks` only; the mainnet instance `snarksm` was not touched (its units were inactive before and after). What changes on the live pad: the hourly clean-up of the hosted files no longer holds the API, a launch never confirmed is dropped after an hour, `POST /api/coins/launch-tx` is limited (10 calls a minute and 20 unconfirmed launches per address, 2,000 in all), a picture is decoded at 25 million pixels at most with 2 at a time, a holder sample whose chain reads failed is no longer counted as taken, the RPC guard checks its breaker after a call's pacing wait, and the health check watches the server's clock. By hand, in this order: (1) rollback copies in `/home/deploy`: `snarks-repo-before-s4.tgz` (engine and ops without node_modules, data or keys) and `devnet-before-s4.sqlite` (an sqlite `.backup`: integrity ok, 40 coins, mode 0600, it holds opt-in addresses); (2) `git archive bca9b6b engine ops` extracted over `/opt/snarks/repo` as `deploy` (the `engine/data` and `engine/keys` symlinks survived) and `bun install --frozen-lockfile` (167 installs, no changes); the 14 files the fixes changed (`api.ts`, `api/launchLimits.ts`, `api/uploadRoutes.ts`, `db.ts`, `dbc/launch.ts`, `epoch/snapshots.ts`, `publicFiles/{decodeGate,image,sweep}.ts`, `rpcGuard.ts`, and `ops/{healthcheck,timesync,remote-setup,provision}.sh`) have the commit's sha256; (3) `sudo bash /opt/snarks/repo/ops/timesync.sh`: exit 0, `timedatectl` says `System clock synchronized: yes` and `NTP service: active`, systemd-timesyncd enabled and active (ntp.ubuntu.com, offset -1.2 ms, jitter 1.9 ms); the box was already synchronised by the image's default, what is new is that the script pins it and the health check watches it; (4) `sudo systemctl restart snarks-api snarks-keeper` at 19:09:07 UTC; (5) `sudo systemctl start snarks-health`: `snarks health: ok` under the unit's own user, so `timedatectl` answers there. Checks after: `/api/treasury`, `/api/coins`, `/api/tiers` and `/api/stats` answer 200; 11 calls to `launch-tx` from one address with a body that fails validation answered 400 ten times and `429` with `retry-after` the eleventh; a 1 x 1 PNG whose header claims 20,000 x 20,000 pixels answered `400 bad_image` and the API journal says `upload refused: the png did not decode: Input image exceeds pixel limit`, a real 1 x 1 PNG answered 200; `audit/s4-poc/s4-upload-memory.ts` on this box (as `snarks`, in a scope capped at 1.5 GiB): 4 pictures of 49,000,000 pixels at once, as the route decoded before, peaked 926 MiB over the decoder's start (111% of the API unit's 1 GiB cap with the API's own 211 MiB peak), and 11 uploads of 25,000,000 pixels through the deployed image code peaked 327 MiB (53%); `web/qa/live-check.cjs` passed 14 of 14 (a fill of 0.02 SOL and 5 ZEC, then a confirmed buy of `$TIER2` with 0.5 test ZEC); no error-level line in the API or keeper journal after the restart. Not proven: the keeper's sample retry has not run live on this box yet (a sample is due at random times inside the window; the next epoch is due 2026-10-06 05:42 UTC), the clean-up's one-hour drop had nothing to drop (no unconfirmed launch in this database), and the memory numbers are this box's with sharp 0.35.5. To go back: `tar -xzf /home/deploy/snarks-repo-before-s4.tgz -C /opt/snarks/repo` and `sudo systemctl restart snarks-api snarks-keeper` (the new files stay on disk, unused; the old health check has no clock test; `timesync.sh` having run only keeps the clock synchronised).
- 2026-10-05 (the Launch form, second pass): the site only, deployed from `fe5fbc8` to the devnet instance `snarks`; the engine, the keeper, Caddy and the mainnet instance `snarksm` were not touched and nothing was restarted. What changed on the page: the fee explainer under the tier picker is one neutral sentence for every tier (the 4% tier: "Buyers and sellers pay 4% on the curve once the launch window has closed; a buy and an immediate sell costs about $7.84 of every $100. Per $100 traded: you get $2.40, holders $0.60, the team $0.20, Meteora $0.80."), followed by the facts the old paragraph held; the warning box and its words are gone, and the 10% confirmation says the same fact in the same words; the Advanced section is gone and "Creator wallet (optional)" is a plain field under First buy. By hand: `npm ci`; the site built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` (the settings of the bundle it replaces); a rollback copy of the live folder on the server, `/home/deploy/snarks-web-before-form2.tgz` (it holds `web/`: `sudo tar -xzf` it with `-C /opt/snarks` to go back); then the rsync of the 2026-10-05 (late) entry (a dry run first showed exactly `index.html`, the new `assets/index-DYtQggp_.js` and `assets/index-A472SvyW.css`, and the removal of the two old assets) and `sudo chown -R root:root /opt/snarks/web`, at 19:52 UTC. The served `index-DYtQggp_.js` is byte-identical to the build (sha256 `b99079c9306b1486...`), names the devnet RPC, holds the new sentence and none of the old words; the old two assets answer 404 and `GET /api/tiers` answers 200. Checks after: `design-check.sh . https://snarks.fun/` exits 0 (`design/review-2026-10-05-form2/design-check-live-snarks.fun.txt`); `web/qa/live-check.cjs` passed 14 of 14 on its second run (the first stopped at its page load, a 30 s navigation limit, before any test money was used; six timed loads afterwards took 2 s each, after a first of 19 s in which three static files took 6 to 7 s, which this record does not explain); the live Launch page at the 1% and 4% tiers, 1440 dark and 390 light, was rendered and each render looked at (`design/review-2026-10-05-form2/`). Before the deploy: the mock-mode flow check passed 145 of 145 with no page errors, `bun test` in `web` 87 pass, the engine copy test 42 pass, `npm run check` 0 errors and 0 warnings, the craft audit no violations.
- 2026-10-05 (the Launch form, third pass): the site only, deployed from `da5b06e` to the devnet instance `snarks`; the engine, the keeper, Caddy and the mainnet instance `snarksm` were not touched and nothing was restarted (`snarks-api` and `snarks-keeper` active before and after, `snarksm-api` and `snarksm-keeper` inactive before and after). What changed on the page, from the owner's decision that the Launch form was "talking too much": under the tier picker there is ONE line per tier ("1% on every trade, paid in ZEC, fixed at launch. Per $100 traded: holders $0.60, the team $0.20, Meteora $0.20."; the 2% tier: "2% on every trade, paid in ZEC, fixed at launch. Per $100 traded: you $0.80, holders $0.60, the team $0.20, Meteora $0.40."; a tier with a creator share names "you"); the preview card has one fact per row and no line under any row ("Trade fee: 1%, fixed at launch", "To holders: 60% of every fee, in ZEC", "Launch window: 99% at launch, 1% from second 5"); what left the form is on the coin page's What is fixed tab and on How it works (a "Round trip" fact and "Wallet-to-wallet sends pay no fee" on the tab, the round-trip cost of every tier and the same sentence on How it works). By hand: `npm ci`; the site built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` (the settings of the bundle it replaces); a rollback copy of the live folder on the server, `/home/deploy/snarks-web-before-form3.tgz` (it holds `web/`: `sudo tar -xzf` it with `-C /opt/snarks` to go back); then the rsync of the 2026-10-05 (late) entry (a dry run first showed exactly `index.html`, the new `assets/index-C5j5TLIB.js` and `assets/index-CAS5PsTx.css`, and the removal of the two old assets) and `sudo chown -R root:root /opt/snarks/web`, at 20:59 UTC. The served `index-C5j5TLIB.js` is byte-identical to the build (sha256 `570f14f481be52ca...`), names the devnet RPC and `/api` as its base, holds the new sentences and none of the old words ("Buyers and sellers pay", "Meteora runs that pool", "shielded delivery first"); the old two assets answer 404 and `GET /api/tiers` answers 200. Checks after: `design-check.sh . https://snarks.fun/` exits 0 (`design/review-2026-10-05-form3/design-check-live-snarks.fun.txt`; every budget held; one warning, as before); `web/qa/live-check.cjs` passed 14 of 14 on its first run (a fill of 0.02 SOL and 5 ZEC, then a confirmed buy of `$TIER2` with 0.5 test ZEC; leftover SOL returned to the faucet address); the live Launch page was rendered at the 1% and 2% tiers and the live coin page of `$SNARKS` with its What is fixed tab open, 1440 dark and 390 light (six renders in `design/review-2026-10-05-form3/`, each looked at, no page errors); the live text was read for all five tiers (one `.fee-fixed` line each, the six one-fact rows, the 10% tick the only place "immediate sell" shows on the form) and for the What is fixed tab of `$SNARKS`, `$TIER2` and `$TIER6` (Round trip $1.99, $3.96 and $11.64). Before the deploy: `bun test` in `web` 92 pass, the engine copy test 46 pass (and `tiers-view` 5 pass), `npm run check` 0 errors and 0 warnings, the craft audit no violations, the mock-mode flow check 147 of 147 with no page errors, the rendered-page accessibility scan 11 findings, the same count as before and none on the Launch or coin pages; eleven mutations of the pages and libraries (each old sentence put back, each moved fact taken away, the tier list and the cost arithmetic bent) were each caught by a test.
- 2026-10-05 (D-4, the showcase coins with pictures, and two copy fixes): the devnet instance `snarks` only; the mainnet instance `snarksm` was not touched (`snarksm-api` and `snarksm-keeper` inactive before and after) and neither were the keeper and Caddy. What changed for a visitor: the board lists $SNARKS, $GREENS and $BLUES, each with its picture, and not TIER2 and TIER6 (probe/FINDINGS.md D-4: the mints, the launch signatures and the picture addresses); the Launch page's 10% tier asks its second confirmation in one line, "I understand: 10% on every trade, fixed at launch, 6% after graduation.", where it used to state what a buy and an immediate sell costs; the graduation threshold reads 6.67 ZEC on a coin's What is fixed tab as it does on the Launch page (it read 6.66 there). By hand, in this order: (1) the two coins launched from the Mac through the live API (`scripts/devnet-showcase-pictures.ts`, 21:30 to 21:31 UTC, on the public devnet endpoint because the Mac's own key was still capped; the server's QuickNode endpoint was not used from the Mac); (2) `PAD_FEATURED_MINTS` in `/etc/snarks/engine.env` set to the three mints with the kit's `instance_set_env` (owner and mode unchanged, root:snarks 0640; the old value is in the D-4 entry, for a rollback) and `sudo systemctl restart snarks-api` at 21:32:29 UTC, the API answering again within 6 s, because the list is read at start; `snarks-keeper` was not restarted and keeps running; (3) the site from `1445039`: no `npm ci` (`npm ls` showed every package at its pinned version), built with `VITE_API=real VITE_API_BASE=/api VITE_RPC=https://api.devnet.solana.com` (the settings of the bundle it replaces), a rollback copy of the live folder on the server, `/home/deploy/snarks-web-before-d4.tgz` (it holds `web/`: `sudo tar -xzf` it with `-C /opt/snarks` to go back), then the rsync of the 2026-10-05 (late) entry (a dry run first showed exactly `index.html`, the new `assets/index-D-HjnUTv.js` and the removal of `assets/index-C5j5TLIB.js`; the stylesheet is unchanged) and `sudo chown -R root:root /opt/snarks/web`, at 21:42 UTC. The served `index-D-HjnUTv.js` is byte-identical to the build (sha256 `8c05b963cf96388a...`), names the devnet RPC once, holds the new tick sentence and not the old one, and has no em dash; the old bundle answers 404 and `GET /api/tiers` answers 200. Checks after: the live words were read in headless Chrome (the Launch page at the 10% tier: the unchanged one-line fee sentence, the new tick, the tile "drops to 6% after graduation", the preview's "When the curve holds 6.67 ZEC", no "immediate sell" anywhere on the page; the coin page of $GREENS, What is fixed: "The curve graduates once it has raised 6.67 ZEC."; no page errors); `GET /api/coins` shows the three coins with their `imageUrl`, the three metadata JSONs and the three pictures answer 200; `design-check.sh . https://snarks.fun/` exits 0 (run twice, the second after the live check: `design/review-2026-10-05-board/design-check-live-snarks.fun.txt`, every budget held, one warning as before); `web/qa/live-check.cjs` passed 14 of 14 on its third run (a fill of 0.02 SOL and 5 ZEC, then a confirmed buy of `$BLUES` with 0.5 test ZEC; leftover SOL returned to the faucet address), the first two runs having stopped at the page load: this Mac's route to the server ran at 40 to 90 KB/s with 255 to 300 ms round trips that evening and the board now carries two 0.5 MB pictures, so the check's 30 s limit for loading the page was not met (nothing reached the faucet or the buy); the board was rendered at 1440 dark and 390 light, every picture loaded, each render looked at (`design/review-2026-10-05-board/`). Before the deploy: `bun test` in `web` 98 pass, the engine tests that read the web sources 199 pass (7 files, the copy test among them), `npm run check` 0 errors and 0 warnings (155 files), the craft audit no violations, the mock-mode flow check 147 of 147 with no page errors (its 10% assertion changed with the sentence), the rendered-page accessibility scan 11 findings, the same count as before and none on the Launch or coin pages. Rollback: the site, the copy above (or the same steps with `da5b06e`); the board, the old `PAD_FEATURED_MINTS` value and `sudo systemctl restart snarks-api`.

- 2026-10-06 (the engine counts its own RPC use): `346f872` deployed to the devnet instance `snarks` only. The mainnet instance `snarksm` was not touched (its units were inactive before and after) except for four settings written into its `engine.env` (step 4). What it changes: the RPC guard counts every request that leaves a process, per method; the API and the keeper write the counts to the new `rpc_usage` table once an hour and log `rpc last hour: ...`; with `PAD_RPC_MONTHLY_CREDITS` set the keeper projects the month and raises `rpc_budget` alerts; `PAD_HOLDER_COUNT_TTL_MS` (default 60 s, floor 10 s) sets the wait between on-chain holder reads of a coin, for the count and the holders table. The devnet instance runs with neither setting, so what it measures is the code the mainnet instance will run, at devnet's volume. By hand, in this order: (1) a rollback copy, `/home/deploy/snarks-repo-before-rpcusage.tgz` (engine and ops without node_modules, data or keys, mode 0600; the pad database needs none: the change adds one table that the older code ignores); (2) `git archive 346f872 engine ops` extracted over `/opt/snarks/repo` (the `engine/data` and `engine/keys` symlinks survived) and `bun install --frozen-lockfile` (167 installs, no changes); the ten source and script files the commit changes have its sha256; (3) `sudo systemctl restart snarks-api snarks-keeper` at 07:37:18 UTC: the API logged its startup line a second later, the keeper's first tick was the resume run of the epoch that is waiting for owner approvals (it runs every 15 minutes), and the table was created when the database was first opened; (4) on the mainnet instance, with the kit's `instance_set_env` (owner and mode unchanged, root:snarksm 0640): `PAD_RPC_MAX_PER_SECOND=8`, `PAD_RPC_SCAN_MAX_PER_SECOND=1`, `PAD_HOLDER_COUNT_TTL_MS=600000`, `PAD_RPC_MONTHLY_CREDITS=1000000` (runbook G13; no `snarksm` unit was started). Checks after: `/api/coins`, `/api/treasury` and `/api/tiers` answered 200; both journals hold no line about 429, rate limits or the breaker and no error kind that was not there before (the keeper's `claim failed ... Simulation failed` lines are older: 17 in each half hour before the restart); at 08:00:01 UTC both units logged their first line, `[keeper] rpc last hour: 573 calls, ~573 credits (top: getAccountInfo 492, getMultipleAccounts 40, sendTransaction 24, getLatestBlockhash 6, getBalance 5)` and `[api] rpc last hour: 113 calls, ~113 credits (top: getAccountInfo 108, getBalance 5)`, and the table holds the same rows (they cover 07:37:18 to 08:00:01, 22.7 minutes, in which the keeper made two resume runs); the engine's own functions, run read-only on those rows through `ops/svc-run.sh`, give 686 credits and a 24-hours-times-30 projection of 20,580 (low until a day of rows exists). **Measured at Helius' weights:** 686 credits in 22.7 minutes and no getProgramAccounts call at all (the holder counts came from the keeper's samples): 1,812 credits an hour if that rate held, 1.30 million a month. A resume run is about 285 calls (about 245 of them getAccountInfo) and runs 4 times an hour, which with the API's 300 calls an hour is about 1,450 an hour, 1.04 million a month: 100 to 130% of the free plan's 1,000,000, at devnet's volume (40 launched coins and an epoch waiting for approvals; mainnet will have few coins and a launch day's page views, so this is a floor for the API's part and a ceiling for the keeper's). Not proven: a full hour or a day (the next lines are at 09:00:01 UTC; the projection and the alerts need 24 hours of rows), the budget check and the holder wait on a live unit (the devnet instance does not set them; `test/rpc-budget.test.ts` and `test/holder-count.test.ts` do), the flush when a unit stops (the next restart will show it), and any mainnet number. To go back: `tar -xzf /home/deploy/snarks-repo-before-rpcusage.tgz -C /opt/snarks/repo` and restart both units (the table stays, unused); the four mainnet lines can stay (the older code ignores them).

## 10. Two instances on one box

Owner decision 2026-10-05: this server runs the devnet demo and, next to it, a staged mainnet instance, isolated. The kit takes
an instance name (`ops/instance.sh`: `snarks` or `snarksm`); every user, path, port and unit name derives from it, and no script
hard-codes a path.

| | `snarks` (devnet demo) | `snarksm` (staged mainnet) |
|---|---|---|
| Mode | devnet | mainnet (`PAD_MODE=mainnet`) |
| Linux user | `snarks` | `snarksm` (no shell, no password) |
| Code | `/opt/snarks/repo` | `/opt/snarksm/repo`: its own `git archive`, pinned to the commit shipped to it, with `engine/data` and `engine/keys` linked into its own data directory (one tree cannot serve two users) |
| Settings, secrets | `/etc/snarks/engine.env`, `secrets.env` | `/etc/snarksm/engine.env` (root:snarksm 0640), `secrets.env` (root 0600) |
| Keys | `/etc/snarks/keys` (0700) | `/etc/snarksm/keys` (0700, files 0600; the API unit cannot see it) |
| Data, wallets | `/var/lib/snarks` | `/var/lib/snarksm`; Zcash wallet `/var/lib/snarksm/zcash/treasury-main` |
| Backups | `/var/backups/snarks`, `snarks-<time>.tar.gz.age` | `/var/backups/snarksm`, `snarksm-<time>.tar.gz.age` |
| API (127.0.0.1 only) | 8787 | 8789 |
| Units | `snarks-api`, `snarks-keeper`, `snarks-backup.timer`, `snarks-health.timer` | the same with `snarksm-` |
| Site folder | `/opt/snarks/web` | `/opt/snarksm/web` |

Shared on purpose: the pinned binaries in `/opt/snarks/bin` (`bun`, `zcash-devtool` and its recorded checksum, which each instance pins
in its own `engine.env`), and the host setup (ssh, ufw, unattended upgrades, hidepid, journald, Caddy). `hidepid=2` hides each user's
processes from the other. Each instance's files are readable only by its own user; the audit in 10.7 tried every path in both directions.

### 10.1 Adding the mainnet instance

```bash
ops/provision.sh <ip> --instance snarksm --mode mainnet --pubkey ~/.ssh/<admin key>.pub --ssh-user deploy            # dry run
ops/provision.sh <ip> --instance snarksm --mode mainnet --pubkey ~/.ssh/<admin key>.pub --ssh-user deploy --apply
```

For an added instance it leaves the host, the other instance and the running Caddyfile alone (`--host-setup` forces the host steps).
It unpacks `git archive HEAD` into `/opt/snarksm/repo` (it prints the commit), makes the user and directories, runs
`bun install --frozen-lockfile`, renders the units, logrotate and the two env templates for the instance, writes `engine.env` from
`engine.env.mainnet.example` with `PAYOUTS_PAUSED=1` and creates the `PAUSED` file (both only the first time: re-running never
re-pauses a live instance and never touches settings or keys), renders the Caddy variants, and enables **only** the backup timer.
The API, the keeper and the health timer are installed but not enabled, so a reboot cannot start them. `--mode` is a check:
`snarks` is devnet and `snarksm` is mainnet, anything else is refused. No site is uploaded unless `--web-dist` names a build made
for this instance (the default `web/dist` may be a devnet build).

Mainnet site: `cd web && VITE_API=real VITE_API_BASE=/api VITE_RPC=<a mainnet RPC URL restricted to the live domain in the provider's
dashboard> npm run build`, then provision with `--web-dist web/dist`. The page learns the mode from the API's `x-pad-mode` header
(`web/src/lib/api.ts`), so there is no other build switch. **No mainnet build has been made or served yet.**

### 10.2 Secrets and keys of the mainnet instance (nothing secret is printed or typed)

```bash
ops/push-secrets.sh snarksm                                  # on the Mac: SOLANA_MAINNET_RPC, HELIUS_API_KEY, ALERT_WEBHOOK_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
ssh deploy@<ip> 'sudo /opt/snarksm/repo/ops/keys-setup.sh snarksm keeper'      # keeper Solana key, made on the server; prints its public key
ssh deploy@<ip> 'sudo /opt/snarksm/repo/ops/keys-setup.sh snarksm treasury'    # Zcash mainnet wallet + age identity; prints its unified address
ssh deploy@<ip> 'sudo /opt/snarksm/repo/ops/keys-setup.sh snarksm pin'         # TREASURY_ZCASH_ADDRESS and ZCASH_DEVTOOL_SHA256 into engine.env
ssh deploy@<ip> 'sudo /opt/snarksm/repo/ops/keys-setup.sh snarksm seed'        # the seed phrase, once, to /root/snarksm-treasury-seed.txt
ssh deploy@<ip> 'sudo /opt/snarksm/repo/ops/keys-setup.sh snarksm seedcheck'   # proves that file derives the treasury address (nothing printed)
```

`push-secrets.sh` reads `~/.config/snarks-pad/rpc.env` (the Helius key) and `alerts.env` (the webhook and the Telegram token and chat number, each may be empty) on the Mac and sends
`/etc/snarksm/secrets.env` (root:root 0600) through ssh stdin; its only output is variable names with `<set>` or `<empty>`. For the devnet
instance it also reads the optional `rpc-quicknode.env` (section 12) and never reads it for `snarksm`. The keeper
key is generated by `bun` as the service user, only when the file does not exist, never overwritten. The devtool's checksum is compared
with the one recorded when it was built before any of it runs. The seed command refuses to run twice.

**The owner reads the seed once, writes it on paper (gate G6), and destroys the file**, with one command from their own terminal:

```bash
ssh -t deploy@<ip> 'sudo cat /root/snarksm-treasury-seed.txt; printf "\nWritten on paper? Press Enter to destroy the file: "; read _; sudo shred -zu /root/snarksm-treasury-seed.txt && clear && echo destroyed'
```

(Tested on 2026-10-05 against a dummy file, never the real one.) `shred` cannot promise that an SSD or a journaling file system forgets
old blocks; the point of it is that the server keeps no plain copy once the paper exists. The wallet's own copy stays, age-encrypted, in
`keys.toml` and in the nightly archives. Never copy the file to a computer.

### 10.3 Caddy: names, two variants, one switch

`/etc/caddy/snarks-sites.env` decides the names: `LIVE_HOSTS` (`snarks.fun`, each with a `www` redirect), `TEST_HOSTS` (`test.snarks.fun` and
the sslip name, which always serve the devnet instance) and `LIVE_INSTANCE` (who the live names serve). `ops/caddy-render.sh` renders two complete
files from it, each checked with `caddy validate`: `Caddyfile.live-snarks` (every name serves the devnet instance, one block) and
`Caddyfile.live-snarksm` (the live name serves 127.0.0.1:8789 and `/opt/snarksm/web`, the test names stay on 8787), and installs the one
`LIVE_INSTANCE` names as `/etc/caddy/Caddyfile` (the old file is kept as `Caddyfile.bak-<time>`). `diff /etc/caddy/Caddyfile.live-snarks /etc/caddy/Caddyfile.live-snarksm`
is exactly what the switch changes.

```bash
ops/switch-live.sh snarksm --check     # on the Mac: runs on the server over ssh, changes nothing
ops/switch-live.sh snarksm             # LAUNCH: snarks.fun -> mainnet (8789); test.snarks.fun and the sslip name stay on devnet (8787)
ops/switch-live.sh snarks              # the way back
```

It refuses unless the target's API answers 200 on its own port with the right `x-pad-mode`, a built site is in its web folder, and the variant
validates. Then it swaps the file, reloads Caddy, asks Caddy itself on the live name which mode answers, and puts the old file back (and says so)
if that is not the target's mode or Caddy would not reload. It starts and stops nothing else: the mainnet units, the unpause and the health timer
are the runbook's launch steps. **It has not been run for real**: only `--check` against this server (refused, correctly: the mainnet API is
stopped and no mainnet site exists), and the swap, the rollbacks and every refusal against a scratch directory with fake `curl`, `caddy` and
`systemctl` (`engine/test/ops-instances.test.ts`). The first real run is a launch-day event.

`test.snarks.fun` needs its DNS A record to this server's address. Caddy asked Let's Encrypt for its certificate at the first reload and got
NXDOMAIN (logged, other names unaffected); it retries by itself with a growing delay. Once the record exists, `sudo systemctl reload caddy`
makes it try at once.

### 10.4 Backups of the mainnet instance

The nightly timer (03:15 UTC) and the Mac pull job cover both instances; archives are `snarksm-<time>.tar.gz.age`, encrypted to the same
owner key as the devnet ones. Restore drill: section 7. Gate G5 (the identity in two places) is the owner's.

### 10.5 What the checks showed (2026-10-05, staged, nothing started)

- `provision.sh --instance snarksm` ran five times (each fix delivered by committing and re-running it); the last run changed no setting, no key, and not the pause.
- Dry runs as the instance's own user with its own settings (`sudo /opt/snarksm/repo/ops/svc-run.sh bun scripts/<name>.ts`, which names the instance it acts on):
  `epoch.ts` printed that payouts are paused (`PAYOUTS_PAUSED=1`) and sent nothing; `config-create.ts` with no multisig printed its usage and exited 2;
  `swap-live-check.ts --amount 1000000` passed every settings check (devtool pinned, the treasury address owned by the wallet, mainnet lightwalletd),
  read the keeper's balances over the Helius mainnet URL (0 SOL, 0 ZEC), got a dry 1Click quote and synced the treasury wallet, and ended `NOT READY`
  because the keeper is unfunded, as it should be; `squads-create.ts` printed the three members with the owner's and backup's real addresses, threshold 2,
  time lock 0, and refused for the same reason. No transaction was signed or sent.
- The mainnet API unit was started once as a smoke test and stopped again: it listened on 127.0.0.1:8789 only, answered `x-pad-mode: mainnet`, `paused: true`, `zcashNetwork: main`, 0 coins; the keeper key was not visible from inside its namespace, and the devnet keys were not readable by it.
- The health check with everything stopped printed `snarksm health: API does not answer;no keeper health log;snarksm-api is not active;snarksm-keeper is not active` and exited 1.
  **G10 is open**: the owner's `alerts.env` holds an empty `ALERT_WEBHOOK_URL`, so no message was sent (for Telegram instead of a webhook: section 6). Put the URL there, run `ops/push-secrets.sh snarksm`, then
  `ssh deploy@<ip> 'sudo systemctl start snarksm-health'` with the API stopped; the journal line `alert webhook answered HTTP <code>` says whether it was accepted.
- Permissions: `/etc/snarksm` 750 root:snarksm; keys 700 with exactly `keeper-mainnet.json` and `treasury.identity.age` (0600); `secrets.env` 600 root; `engine.env` 640 with no secret-looking line;
  data, wallet, backups 770 / 700 / 770; the seed file 600 root. Nothing under the instance's paths is readable by others. All twelve cross-instance reads (each user against the other's keys, settings, data, wallets, backups) were denied.
- Logs: 64,086 journal lines and 9,373 Caddy lines held 0 matches for the literal Helius key, 0 for the first four seed words, 0 unmasked `api-key=`, 0 `AGE-SECRET-KEY`, 0 keypair arrays, 0 full mainnet addresses.
- Restore drill of the newest `snarksm` archive on the Mac, decrypted files on a RAM disk: integrity ok on `mainnet.sqlite` and the wallet database, 0 epochs / 0 opt-ins / 0 coins, the wallet read 0.00000000 ZEC in every pool, key files `keeper-mainnet.json` and `treasury.identity.age` only, `RESTORE DRILL OK`.
- The devnet instance afterwards: API and keeper never restarted, `https://snarks.fun/` still `x-pad-mode: devnet`, `web/qa/live-check.cjs` 14 of 14.

### 10.6 Not done, said plainly

- The mainnet keeper has never run; the API ran for under a minute. No mainnet site is built, no `switch-live.sh snarksm` ran, the multisig and the DBC config do not exist, the keeper holds no SOL and no ZEC.
- No alert channel is set (G10: Telegram, section 6, or `ALERT_WEBHOOK_URL`) and the external uptime monitor (G9) is not set up.
- `test.snarks.fun` has no certificate until its DNS record exists.
- The health timer of the mainnet instance is installed but disabled on purpose (it would report "PAUSED" and "keeper not active" every five minutes while staged); enable it at launch.

### 10.7 The staged instance at the rehearsal commit (2026-10-06)

`snarksm` was brought to `150a429` for the quiet rehearsal. Nothing of it was started or enabled, and the devnet instance was not touched (its API and keeper kept pids 180307 and 180308, started 07:37:18 UTC). By hand, in this order:

1. A rollback copy, `/home/deploy/snarksm-repo-before-rehearsal.tgz` (engine, ops and web without node_modules, data or keys; 0600).
2. `git archive 150a429 engine web ops` made on the Mac, sent to `/home/deploy`, extracted over `/opt/snarksm/repo` as `deploy` (the `engine/data` and `engine/keys` symlinks survived), `bun install --frozen-lockfile` (sharp 0.35.5 added). The server's 463 files equal the commit's by sha256 and nothing extra is there; the installed unit files equal the commit's templates (nothing to re-render); `ZCASH_DEVTOOL_SHA256` equals the recorded checksum.
3. The public files, which this instance did not have (it was provisioned before contract v2.7): `/var/lib/snarksm/public/{i,m}` `snarksm:caddy` 2750 and `setfacl -m u:caddy:--x /var/lib/snarksm`, the commands of `ops/remote-setup.sh`; `PUBLIC_DIR` and `PUBLIC_BASE_URL=https://snarks.fun` added to `engine.env` with `instance_fill_env` (root:snarksm 0640; the old file is kept root-only as `/root/snarksm-engine-settings.before-public-fill`). Without an https `PUBLIC_BASE_URL` the mainnet API refuses to start. A re-run of `ops/provision.sh --instance snarksm` does the same fill by itself; this was done by hand to keep the tree equal to the pinned commit.
4. Read-only dry runs as `snarksm` through `ops/svc-run.sh`: a config one-shot, `scripts/epoch.ts`, `scripts/swap-live-check.ts --amount 1000000` and `scripts/squads-create.ts`; their results are in `audit/GO-NO-GO.md`, "S4 delta addendum, second pass". Nothing was signed or sent.
5. `SNARKS_INSTANCES=snarksm ops/pull-backups.sh`: a fresh `snarksm` backup on the server and its copy in `backups-remote/` (`snarksm-20261006T102227Z.tar.gz.age`); `ops/restore-drill.sh` on it with `TMPDIR` on a RAM disk printed `RESTORE DRILL OK`.

Not done: the mainnet site (its browser RPC is the owner's call, `ai/progress.md`), `ops/switch-live.sh`, and any unit start. To go back: `tar -xzf /home/deploy/snarksm-repo-before-rehearsal.tgz -C /opt/snarksm/repo` (the older code ignores the two added settings).

## 11. Coin images and metadata (contract v2.7)

A creator picks a picture on the Launch page; the API checks it and stores a clean copy, and every launch writes a metadata JSON that the coin's
on-chain address names. Both are plain files, served by Caddy, never by the API process.

| | |
|---|---|
| Upload | `POST /api/uploads` (multipart field `file`, at most 5 MB, PNG / JPEG / WEBP / GIF decided by the first bytes). Answers `{ url, width, height, bytes }`. 10 uploads per address per minute. Since v2.8.2 a picture is decoded at 25 million input pixels at most, 2 at a time with 9 waiting; the 12th upload in flight is `503 busy` with `retry-after: 5` |
| Files | `/var/lib/<instance>/public/i/<24 hex>.<ext>` (named by the hash of the stored bytes, so a picture sent twice is one file) and `/var/lib/<instance>/public/m/<mint>.json` |
| Served at | `<PUBLIC_BASE_URL>/i/<name>` (cached a year, immutable) and `<PUBLIC_BASE_URL>/m/<mint>.json` (a minute): Caddy `file_server` blocks in `ops/templates/Caddyfile.site`, with `nosniff` and `Access-Control-Allow-Origin: *`. The engine serves the same two paths itself in dev |
| Settings | `PUBLIC_DIR` and `PUBLIC_BASE_URL` in the instance's `engine.env`. `ops/remote-setup.sh` fills them when missing or empty (the address from `/etc/caddy/snarks-sites.env`) and never overwrites; `ops/switch-live.sh` moves `PUBLIC_BASE_URL` with the names. **The API on mainnet refuses to start unless `PUBLIC_BASE_URL` is an https address**: it is written on chain in every coin's address and can never change |
| Sweep | when the API starts and every hour, 200 files at a time with the event loop given a turn between batches (it no longer holds the API while it reads the folders): a launch never confirmed after 1 hour is dropped, its coin row and its metadata; the metadata of a mint with no row after 24 h; uploaded pictures no coin uses after 24 h. A launch whose mint exists on chain is never swept, even if nobody called confirm |
| Backups | `public/` is in the nightly archive (section 7) |

Checks (as `deploy`):

```bash
sudo -u caddy cat /var/lib/snarks/public/i/placeholder.png >/dev/null && echo "caddy can read the files"
sudo -u caddy ls /var/lib/snarks/data 2>&1 | head -1                       # must say: Permission denied
sudo -u caddy cat /var/lib/snarks/data/devnet.sqlite 2>&1 | head -1        # must say: Permission denied
curl -sI https://<host>/i/placeholder.png | grep -iE 'HTTP/|content-type|cache-control|x-content-type'
sudo -u snarks sh -c 'cd /opt/snarks/repo/engine && /opt/snarks/bin/bun -e "import sharp from \"sharp\"; console.log(sharp.versions.sharp, sharp.versions.vips)"'
```

**The address follows the live name.** `snarks` (devnet) is served from `https://snarks.fun` now; at the launch-day switch `ops/switch-live.sh snarksm`
points `snarks.fun` at mainnet and moves the devnet instance's `PUBLIC_BASE_URL` to the first test name (`test.snarks.fun`, which needs its DNS record) and
restarts its API. A coin's address is written on chain when it launches and never changes, so **devnet coins launched before the switch keep pointing at
`snarks.fun`, which then serves the mainnet files: their pictures and names stop answering in a wallet or explorer. They are test coins.** Coins
launched on devnet after the switch point at the test name and keep working. The mainnet instance is always `https://snarks.fun`.

**Deploying this by hand** (what ran on 2026-10-05, section 9): the public directories and the ACL need `acl` installed and the commands of `ops/remote-setup.sh` "public files" step; `PUBLIC_DIR` and `PUBLIC_BASE_URL` go into `engine.env` before the API restarts (a mainnet instance refuses to start without an https base); check that sharp loads as the instance user before restarting the API; render Caddy with `--variants-only` and read the diff before `--reload`; sync the site with `sudo rsync` (its folder is root-owned).

Not done, said plainly: an image cannot be removed once a coin uses it (its metadata names it); the placeholder is cached for a year like every
picture under `/i`, so changing it later does not reach a wallet that already has it; `POST /api/coins/launch-tx` is limited since v2.8.2 (10 calls a minute
and 20 unconfirmed launches per address, 2,000 in all) but only by the address the proxy reports: behind a client that rotates addresses the 2,000 cap and the
hourly sweep are what bound the rows, at most 2,000 small files and rows at any time.

## 12. The devnet instance's RPC endpoint

Since 2026-10-05 the devnet instance `snarks` reads Solana through a QuickNode devnet endpoint, because the Helius key's credits ran out (section 9,
"an RPC cap"). The mainnet instance `snarksm` is not touched by any of this: its provider is still open (`ops/MAINNET-RUNBOOK.md` G13).

| | |
|---|---|
| Setting | `SOLANA_DEVNET_RPC` in `/etc/snarks/secrets.env` (root:root 0600): the provider's **full HTTPS URL**. The key is in the URL's path, so the URL is the secret: never in a command line, a log, a commit, a message, or `engine.env` (which the service user can read). The empty `SOLANA_DEVNET_RPC=` line that the 2026-10-05 public-endpoint trial left in `engine.env` is harmless: both unit files read `secrets.env` after `engine.env`, so its value wins |
| Plan | QuickNode free trial, one month from 2026-10-05: 10 million credits, 15 requests a second, `getProgramAccounts` 3 a second. **The trial ends about 2026-11-05: the devnet demo must move to another endpoint before then** (below) |
| Engine | `SOLANA_DEVNET_RPC` wins over `HELIUS_API_KEY`, which wins over the public endpoint; an empty value counts as not set; a value that is not an http(s) URL stops startup without printing it (`devnetRpc` in `engine/src/config.ts`, `test/rpc-url.test.ts`). web3.js derives the websocket address its confirmations use from the same URL over wss. Startup says only the host (`sudo journalctl -u snarks-api -n 3`: `RPC host <name>.solana-devnet.quiknode.pro`), and every log line masks the URL's path, its query values and any login (`src/util/redact.ts`) |
| Pacing | `PAD_RPC_MAX_PER_SECOND=7` and `PAD_RPC_SCAN_MAX_PER_SECOND=1` in `engine.env`. The API and the keeper each pace themselves, so the caps add up to 14 and 2, under the plan's 15 and 3. Without it the keeper's first holder sampling after the switch (the 40 launched coins read one after the other) was answered `429 15/second request limit reached` and opened its circuit breaker, with 36 of the 40 coins skipped (section 9, 2026-10-05 QuickNode entry). Off unless set, so the mainnet instance is unchanged |
| Trade sweep | The API fills the trades tape from each board coin's pool signatures once a minute (`engine/src/dbc/tradeIndex.ts`, 2026-10-12), reading at most `PAD_TRADE_INDEX_MAX_TX_PER_ROUND` transactions a round (default 120, about two RPC calls a second while a backlog clears, under the pacing cap). Coins in `PAD_HIDDEN_MINTS` are not swept, on devnet and on mainnet alike; the cursor per pool is the `trade_cursor:<pool>` row of the meta table. `PAD_TRADE_INDEX=0` in `engine.env` turns the sweep off (the tape then holds only trades the site itself confirmed) |

**How a new endpoint gets on the server** (nothing is typed, echoed or put on a command line):

1. The owner saves the full URL on the Mac in `~/.config/snarks-pad/rpc-quicknode.env`, one line, `QUICKNODE_DEVNET_URL=<the URL>` (the name differs from the engine's on purpose, see the rule below). A different provider uses the same line; only the file's name says QuickNode.
2. `ops/push-secrets.sh snarks` (on the Mac) rewrites `/etc/snarks/secrets.env` with `SOLANA_DEVNET_RPC`, `HELIUS_API_KEY`, `ALERT_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` and prints their names with `<set>` or `<empty>`. `RPC_URL_FILE` overrides the file's path. It refuses a URL that is not a plain https address. With the URL the Helius key may be absent (its line is then written empty). With no URL line it writes no `SOLANA_DEVNET_RPC` line at all, so the Helius key is used again.
3. `ssh deploy@<ip> 'sudo systemctl restart snarks-api snarks-keeper'`, then check that the startup lines name the new host, that `sudo journalctl -u snarks-api -u snarks-keeper --since <restart>` has no `429`, `rate_limited` or `circuit breaker` line, and that a quote answers 200 (`curl -s -o /dev/null -w '%{http_code}\n' 'https://snarks.fun/api/coins/<mint>/quote?side=buy&amount=1000000'`).

**The rule: the server's RPC endpoint is never used from the Mac.** The trial's credits and its per-second cap belong to the demo. Nothing on the Mac reads `rpc-quicknode.env`:
the engine's devnet mode loads only `~/.config/snarks-pad/rpc.env` (the Helius key), and the QuickNode line carries another variable name. Local probes, local tests,
`web/qa/live-check.cjs` (it talks to the public devnet RPC) and scripts run on the Mac use the Mac's own Helius key or the public devnet RPC
(`https://api.devnet.solana.com`, which refuses `getProgramAccounts` on Token-2022, so a holder read from the Mac needs a Helius key that has credits). Never paste the URL into a shell, a script,
a `.env` file or a chat.

**Before the trial ends (about 2026-11-05):** get the next endpoint (a paid QuickNode plan, Helius with credits, or another provider's devnet URL), save its URL in
`rpc-quicknode.env`, run steps 2 and 3, and read the new `RPC host` line. If the plan's caps differ, change the two pacing settings with
`sudo bash -c '. /opt/snarks/repo/ops/instance.sh && instance_load snarks && instance_set_env /etc/snarks/engine.env PAD_RPC_MAX_PER_SECOND <n>'` and restart. If
nothing is done, the endpoint starts answering errors, the engine's circuit breaker opens, and the site falls back to what v2.8.1 does for any unreadable chain
(lists from the database, `503 chain_unavailable` on the chain routes, a dash for the numbers only the chain knows): degraded, not hung.

**Back to the Helius key:** `RPC_URL_FILE=/nonexistent ops/push-secrets.sh snarks` (no URL line is written), then step 3. That works only once the Helius key has credits again.
- 2026-10-06: the site only, deployed from `b1da242` to the devnet instance `snarks` (rsync of web/dist after a backup copy of /opt/snarks/web; engine, keeper, Caddy and `snarksm` untouched). The line under the tier picker now reads only "{n}% on every trade, paid in ZEC, fixed at launch." (owner: remove the per $100 lines too); the served index-Bt4izhIY.js carries it and no "Per $100 traded".
- 2026-10-06 (evening, UTC): contract v2.9 and v2.9.1 deployed from `3fa1c54` to BOTH instances with `ops/update-instance.sh` (new: rollback copies of code, database and site in `/home/deploy`, named by commit and time, then the code archive over `/opt/<instance>/repo`, the API restarted, the keeper only if it was running, the site built and checked as served). Devnet `snarks` first (keeper restarted, it was running), checked live: `qa/live-launch.cjs` 21/21 and `qa/live-check.cjs` 14/14 against test.snarks.fun. Then mainnet `snarksm` at 23:17 UTC: `snarksm-api` restarted, `snarksm-keeper` left stopped (rehearsal), served bundle `index-BF3elYLK.js` byte-identical to the build. What changes on the live pads: the wallet signs a launch first and the engine adds the coin's signature after checking it (`POST /coins/launch-cosign`), sends are watched over plain HTTP (the mainnet browser RPC has no signatureSubscribe), stranded launches are recorded by the engine, the wallet profile and menu, shielded delivery readable only with a signature, `PAD_HIDDEN_MINTS`, a priority fee on trades and claims. Rollback: `/home/deploy/snarksm-{repo,web}-before-3fa1c54-20261006T231718Z.tgz` and `snarksm-db-before-3fa1c54-20261006T231718Z.sqlite`.
- 2026-10-06 23:24 and 23:26 UTC: the S5 review nits (fresh-blockhash launch pre-check, update script builds the site before the restart) deployed from `f2c49d7` to `snarks` and from `b1974ce` (same code plus a QA result file) to `snarksm` with `ops/update-instance.sh`; test-site live launch 21/21 afterwards; mainnet keeper still stopped. Rollback copies `*-before-f2c49d7-20261006T232424Z*` and `*-before-b1974ce-20261006T232651Z*` in `/home/deploy`.
- 2026-10-07 01:49 to about 03:02 UTC: the site copy pass (owner: no other launchpad named, one line per fact, nothing internal or stale) and its follow-ups, deployed with `ops/update-instance.sh` as five commits to `snarks` (`3256673`, `61939c7`, `a57a6b8`, `905b8f8`, `0bdd260`) and two to `snarksm` (`905b8f8` at 02:51; `0bdd260` right after its save point at 02:59, the exact minute is in its rollback copy's name). Engine code unchanged in substance (comments only); each run restarted the API, the mainnet keeper stayed stopped (inactive before and after). Every run printed the served bundle equal to the build and `/api/coins` 200. Checks on the final commit: site check 0 errors, site tests 130 pass 0 fail, engine copy tests 51 pass, engine typecheck clean, mock walk-through `web/qa/flow-check.cjs` 156 of 156, no page errors. Live: the mainnet text re-read with `web/qa/copy-dump.cjs` (design/copy-audit-2026-10-07/mainnet-final, 2,740 words against 4,976 before): 0 other launchpads named, 0 of the removed lines; screenshots of every route at 1440, 390 and 1280 in both themes on the test site (design/copy-audit-2026-10-07/live-devnet, no horizontal scroll) and close-ups of Home, Token info, Launch and Payouts on both sites. Rollback copies `*-before-<commit>-20261007T*` in `/home/deploy`. Seen and not caused by this: the test site's three demo coins (launched before the switch) point their pictures at snarks.fun/i, which now serves the mainnet instance, so they 404 (section 11); the test site's round due 2026-10-06 05:42 UTC had not run by 02:30 UTC on 2026-10-07 with its keeper active (not investigated: reading the server journal needs the owner's permission).
- 2026-10-07 07:09 to 09:20 UTC, both instances with `ops/update-instance.sh`: the stalled-round alerts (cc49a12: `keeper_sol_low` from the keeper, "payout round overdue" from the health check), the bulk account reader that learns the provider's getMultipleAccounts limit (0a65e31, 161d03c: QuickNode's trial plan allows 5 keys a call and had parked the test round with HTTP 413), the health check's hourly repeat of a standing problem plus one "recovered" line (c95146a), the Fridge-door hero back on Home (715162a, 2f4f093), the launch co-sign on the pad's own verifier (812f23b), and the test network's claim co-signer (4dc3601: the devnet keeper approves its own vault claims after the owner tool's decode; mainnet ignores `DEVNET_OWNER_KEYPAIR`, config test). Final commit on both: `4dc3601`; the test keeper's start line reads "claim co-signer set"; the mainnet keeper stayed stopped (its start line will read "none"). Test site: the 2026-10-06 round, parked 25 h (the keeper's SOL ran out at 867,280 lamports, then the 413), was unstuck by 0.5 test SOL from the devnet faucet key (`4TheSN5d…`), 34 approvals by hand from the Mac (`scripts/squads-proposals.ts approve`, devnet owner key), and the reader fix; `epochsNeedingAttention` 0 and no open alert by 08:46 UTC. Rollback copies `*-before-<commit>-20261007T*` in `/home/deploy`.

## 13. The first mainnet payout round (2026-10-07)

Evidence and timeline: `ops/REHEARSAL-DAY.md`, "The first mainnet round". Plan: `ai/MAINNET-RUN-PLAN.md`. Code on both instances: commit `4dc3601`
(deployed with `ops/update-instance.sh snarks` and `snarksm`, served bundle equal to the build). Nothing in this section is a secret: no key or
endpoint was changed.

| | |
|---|---|
| Settings changed for the run (`snarksm`, `engine.env`) | `PAD_SHIELDED_MIN_PER_HOLDER_ZATS=50000`, `PAD_SHIELDED_MIN_SWAP_ZATS=150000`, `PAD_SWAP_MIN_ZATS=150000`, `PAD_SWAP_MAX_LOSS_BPS=1500`, `PAD_FIRST_EPOCH_AT=2026-10-07T13:10:39Z`, `PAYOUTS_PAUSED=0` (the pause lifted) |
| Restarts | `snarksm-keeper` 12:30:47 UTC (start line: mainnet, co-signer none); `snarksm-api` 12:43 UTC so it read `PAYOUTS_PAUSED=0` (its old environment had sent two "payouts are PAUSED" lines to Telegram); `snarksm-keeper` again at 14:00 UTC after the restore below |
| Restored at 14:00 UTC | `PAD_SHIELDED_MIN_PER_HOLDER_ZATS=100000`, `PAD_SHIELDED_MIN_SWAP_ZATS=1000000`, `PAD_SWAP_MIN_ZATS=1000000`, `PAD_SWAP_MAX_LOSS_BPS=700`, `PAD_FIRST_EPOCH_AT=` (cleared); `PAYOUTS_PAUSED=0` kept, so the mainnet keeper now pays on its own two-day cadence: next round 2026-10-09 13:10:54 UTC |
| Result | round `epoch-1791378654800` status `ok`; claims 241,690 + 31,840 zats; holders 181,268 / team 60,422; 1Click 230,081 in, 205,081 out; one shielded tx `8a1c62d68714655f3784b47b7eee1de2e0ea6d5b5fdc8e275c8e2236e8f8e3fb` (block 3,509,544), outputs 120,936 and 60,332 zats; `epochsNeedingAttention` 0; health `ok` |
| Not yet confirmed | the owner's Zodl showing the two notes with the memo, and the site's memo check |
| Devnet (`snarks`) | the claim co-signer (commit 4dc3601, devnet only) is set and announced in the keeper's start line; its first unattended use is the round due 2026-10-08 05:42 UTC |

## 14. Startup checks and setting rules (audit S6, 2026-10-07)

- On mainnet the keeper and the API refuse to start without `SOLANA_MAINNET_RPC` (they used to fall back to the public RPC without a word). The mainnet server has it in secrets.env; if a restart ever prints `refusing to start the keeper on mainnet`, that line is missing from the env file.
- They print `ALERT config (...)` in their first journal lines when `ZCASH_LIGHTWALLETD` is unset (devtool would be told to use the local-chain address 127.0.0.1:8137) and, for the API, when `PUBLIC_DIR` is unset (files would be written where Caddy does not serve). Fix the env file and restart; both are warnings, not refusals.
- Every numeric setting (zat amounts, cadences, limits) reads a blank value as its default and refuses a misspelt one at startup; before, a blank `PAD_SWAP_MAX_ZATS` was a cap of 0 (every opted-in holder paid on the public rail) and a blank `PAD_EPOCH_EVERY_HOURS` meant a round every tick. The rule is the same as the S3 one for safety knobs. `PAD_API_PORT=0` still means any free port.
- Records of the hunt: audit/S6-HUNT-PROGRESS.md (ledger) and audit/S6-LENS-*.md (the six lens reports).

## 15. The API's own RPC key (audit S6, product decision 5)

The mainnet API and keeper used one Helius key and budget, so a flood of public chain reads could burn the keeper's rounds. Now:
1. Make a second key in a SEPARATE Helius project (or a QuickNode endpoint: Helius keys in one project isolate requests but share the plan's budget). Put it on the Mac as `~/.config/snarks-pad/rpc-api.env`, one line, `HELIUS_API_KEY=<key>`.
2. `ops/push-secrets.sh snarksm api` writes `/etc/snarksm/secrets-api.env` (and the same for `snarks`). The API unit reads it after `secrets.env`, so the API runs on this key; the keeper keeps the shared one. Without the file nothing changes.
3. Restart the API only (`sudo systemctl restart snarksm-api`); the keeper is untouched. Rotate the API key the same way at any time. The keeper's key is rotated only while it is idle between rounds.
4. The API also stops making chain reads past `PAD_API_CHAIN_ROUTE_CEILING_PER_HOUR` (default 3,000 route builds an hour, pad-wide); database views keep serving, chain routes answer 503 until the hour turns.

## 16. The pad's launch signer (Meteora's ask, 2026-10-08)

Trading terminals (Jupiter, Axiom, GMGN and the others) attribute a DBC launch to a launchpad by one fixed key that signs every launch transaction: a read-only signer (a reference launch on mainnet carries its pad's signer as the fourth account, signer, not writable, in no instruction). The engine adds the pad's signer to every launch it builds and signs with it in the co-sign step, after the creator's wallet. Since 2026-10-12 the signer is named by an SPL Memo instruction (data `snarks.fun`) appended to the launch: Phantom rebuilds a transaction from its instructions when it adds its Lighthouse checks and dropped the unreferenced signer, so every Phantom launch on 2026-10-11 was refused `tx_mismatch: signers` (three attempts, 21:39 to 21:41 UTC, nothing spent). Deployed with `ops/update-instance.sh snarksm` and `snarks`. The key holds nothing and can only sign; a leak costs the pad its label until the key is rotated (make a new one, tell Meteora the new address).
1. On the server: `sudo ops/keys-setup.sh snarksm signer` (and `snarks` for the test site). It makes `/etc/<instance>/api-keys/launchpad-signer.json` (0600, the instance's user; the API reads it, the keeper's key directory stays closed to the API), adds `LAUNCHPAD_SIGNER_PATH` to `engine.env`, and prints the public key. Never overwrites an existing key.
2. `sudo systemctl restart <instance>-api`. `GET /api/tiers` then shows `launchpadSigner`; a launch built after that carries it (three signatures: wallet, coin, pad).
3. Send the public key to Meteora so the terminals map it to "SNARKS pad". Without the key the API starts with a warning and launches are built without it.

## 17. The product-pass deploy (2026-10-08)

Mainnet (`snarksm`) updated to save point 15f2a01 at 17:14 UTC inside the agreed window (13:00 to 20:00 UTC, after the devnet canary round of 05:42 UTC ran clean), with the owner at the keyboard: pause file first, `PAD_SWAP_MAX_LOSS_BPS` 700 to 300 in engine.env (the cap is now the withdraw fee plus 300 bps), then `ops/update-instance.sh snarksm` (API, keeper and site), then the checks from outside (`/api/treasury` paused true, the `orphaned` list with $SNKTEST's 31,840 zats and its release date 2026-11-07, `/api/tiers` `launchpadSigner` = GQgxCQnzCJQKYP8m5FyyGDVe33ysBmJWvghoVFBFDfmX, bundle built = served, both units active, no startup warning), then the pause file removed. Rollback copies: `snarksm-{repo,web,db}-before-15f2a01-20261008T171422Z`.

Three earlier runs of the update script were cut by "Connection closed by <server> port 22" at different steps: the server's sshd drops new connections at random while bots keep its MaxStartups slots busy (10:30:100). The script now opens one connection with retries and reuses it for every step and for rsync (ControlMaster); a run that cannot connect stops before changing anything. A lasting fix is on the server side (fail2ban or a higher MaxStartups): the owner's call.


## 18. The launch lookup table (Phantom's warning, 2026-11-13)

Why: research/PHANTOM-WARNINGS.md, the 2026-11-13 section. A launch with a first buy is 1,025 bytes; Phantom cannot fit its checks and shows the "malicious dApp" warning. The table shrinks the launch so the checks fit.

Order, per instance, after the configs exist and the code is deployed (`ops/update-instance.sh`):

1. Dry run as the service user: `sudo /opt/snarksm/repo/ops/svc-run.sh bun run lut:create` (mainnet; `/opt/snarks/repo/...` for devnet). It prints the keys every launch shares, the keeper address, the rent, and signs nothing. It refuses when the keeper holds less than the rent plus fees.
2. Real run: the same command with `-- --i-understand-this-creates-a-lookup-table`. It prints the table address, the create and extend signatures, and `read back: N addresses, every key present`. A crash between create and extend is resumed by running it again (the pending create is recorded in the database, as config:create does).
3. `LAUNCH_LUT=<table>` into `/etc/<instance>/engine.env` with the kit's `instance_set_env` (owner and mode unchanged), then `sudo systemctl restart <instance>-api`. The keeper does not read it.
4. Check, free first: `ops/lut.sh <instance> check` (`bun run lut:check` as the service user) compiles one sample launch per config with and without the table and prints both byte sizes and how many accounts the table covers; it signs nothing. Fails when `LAUNCH_LUT` is set but the launch names no table, or a launch is over 1,232 bytes. Then the paid proof: the API's startup line no longer warns about `LAUNCH_LUT`; one launch from Phantom, its transaction read back with `getTransaction` (`maxSupportedTransactionVersion: 0`): `addressTableLookups` names the table, or is empty if Phantom recompiled without it, and in both cases the launch is co-signed and lands.
5. After a new config is added (`config:create`, the D-3 entry in section 9): `bun run lut:create -- --lut <table> --i-understand-this-creates-a-lookup-table` sends only the missing keys. A new address is usable one slot after it was added.

Rollback: remove the `LAUNCH_LUT` line and restart the API; launches build without the table again (the warning returns). The table stays on chain; it costs nothing to leave and can be deactivated and closed by the keeper later.

Steps 1 to 3 from the Mac, without pasting a long line: `ops/lut.sh <instance> dry`, `ops/lut.sh <instance> create`, `ops/lut.sh <instance> set <table>`. Never give a command of the form `svc-run.sh env VAR=... cmd` to paste over ssh: on 2026-11-14 a paste that wrapped at the line break ran `svc-run.sh env` alone, which printed the instance's whole environment, secrets included, into the terminal (every printed key has to be rotated, runbook G13).

Done on the mainnet instance `snarksm`, 2026-11-14: `7866937` deployed with `ops/update-instance.sh` (05:59 UTC; the first mainnet dry run on `13d36c8` had failed as `paced` because the script built all 13 configs' launches at once, and `7866937` builds them one at a time); table `J5zNeKNmWjz3r2KR39gAAoMpCFtdvUWkLuvRUVRgKXzu` created and extended with 20 addresses by the keeper `HEB9rraBupdhPPkPa6417PVpNwLWFSWc4ZkhtqkEsiMS` (create `2qZEj5UB…PmWp`, extend `5WrukEik…Kjva`, read back 20 of 20); `LAUNCH_LUT` set and `snarksm-api` restarted, its startup log without the `LAUNCH_LUT` warning and without any `[lut]` error; the table read back from `api.mainnet-beta.solana.com`: authority the keeper, 20 addresses, not deactivated. `09ad492` deployed 06:52 UTC and `ops/lut.sh snarksm check` run as the service user: on all 13 configs a launch with a first buy and the Noir handover is 6 instructions and 21 accounts, 1,116 bytes without the table and 902 bytes with it (8 accounts looked up, 13 static), so the table takes 214 bytes off and leaves 330 bytes under the 1,232 limit where there were 116. Not yet done: step 4's Phantom launch (real money, the owner's), which is what shows Phantom's checks now fit.

- 2026-11-19 (00:50 UTC): `d0d92fe` deployed to the mainnet instance `snarksm` with `ops/update-instance.sh snarksm` (engine, ops, site; keeper stayed stopped). Why: RPC budget alert #78; the graduation sweep read every unmigrated coin's pool every minute (41 coins, about 2,460 getAccountInfo an hour, 90% of the API's reads). Now an open curve is read every 10 minutes. Checked after: `snarksm-api` active, `/api/coins` 200 locally and on https://snarks.fun, served bundle hash equals the build, the new code marker is on the server. Proof still to run: the same 24-hour `rpc_usage` query on 2026-11-20 (getAccountInfo expected near 6-7k, from 64.5k). Rollback: `/home/deploy/snarksm-{repo,web}-before-d0d92fe-20261119T005002Z.tgz` and `snarksm-db-before-d0d92fe-20261119T005002Z.sqlite`.
- 2026-11-22 (13:36 UTC): `c5fff84` deployed to the mainnet instance `snarksm` with `ops/update-instance.sh snarksm` (engine, ops, site; keeper stayed stopped). Carries the competition Result section with the link to the published score.py output, and the pad pot staleness fix (`e5e2674`). Checks: bundle built = served, `/api/coins` 200, `/api/pot` 200 with a fresh `asOf` about a minute after the restart (one `chain_unavailable` in the first seconds), served `Creators` chunk contains the result text and the output link. Rollback copies `snarksm-{repo,web}-before-c5fff84-20261122T133606Z.tgz`, db `.sqlite`.
- 2026-11-22 (13:47 UTC): `e95d732` deployed to the mainnet instance `snarksm` with `ops/update-instance.sh snarksm` (keeper stayed stopped). Why: the pad's pot left coins unread when the shared RPC queue was busy; a paced coin is now retried 3 times. Rollback: `/home/deploy/snarksm-{repo,web}-before-e95d732-20261122T134730Z.tgz` and `snarksm-db-before-e95d732-20261122T134730Z.sqlite`.
- 2026-11-22 (17:39 UTC): `46698c1` deployed to `snarksm` with `ops/update-instance.sh snarksm` (keeper stayed stopped). Why: the home page said 'Payout due now' for 15 days; a time more than an hour past now reads 'Next payout not announced. Last payout Nd ago'. Rollback: `/home/deploy/snarksm-{repo,web}-before-46698c1-20261122T173927Z.tgz` and `snarksm-db-before-46698c1-20261122T173927Z.sqlite`.
