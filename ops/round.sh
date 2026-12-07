#!/usr/bin/env bash
# Runs one payout round on the server, from this machine, as the keeper would: `bash ops/round.sh snarksm` (or snarks).
# Exists because the full ssh line is long enough to wrap in a terminal, and a wrapped line splits the command: `env`
# then runs with no command and prints the whole service environment, secrets included (seen 2026-10-12). One line here.
# `--samples` lists each coin's holder samples instead; `--take` stores one more sample for every coin.
# PAD_HELD_CLAIM_KINDS=damm_position,surplus keeps the DAMM position and the partner surplus out of the round: the drop-in holds the
# position; the surplus claim has no minimum in code and would propose a 71-zat Squads claim (measured 2026-10-12) that needs another approval.
# --all-holders runs one round with every zats to holders (team 0). Owner-approved one-offs only (2026-10-16);
# --team-bps N [wallets] runs one round with team share N bps, those wallets left out of the holders, every positive share paid, and the DAMM position released (owner-approved 2026-10-28, $250 to holders).
# the override lives on this command line, never in the server env, so the next round is normal automatically.
# --batch runs a normal round with PAD_CLAIM_BATCH=1: every coin's claim goes into ONE Squads batch, the owner approves once
# (pilot flag, 2026-10-30; becomes the default after the mainnet pilot round is verified). It holds only the surplus: the DAMM
# position fees are claimed, since one approval covers every inner claim and the pool fees are most of the money (2026-10-30).
# --batch-team-bps N runs the batch round with team share N bps for this round only (owner-approved one-off; 7500 = 25% to
# holders, 2026-10-31). The batch flag must ride along: without it a resume could open per-coin proposals for the coins not in the batch.
# --collect-team runs a plain round with PAD_NO_HOLDER_FEES=team: a coin with no eligible holder is claimed and the whole claim is the
# team's (owner rule 2026-11-16). One Squads proposal per such coin. The flag lives on this command line only; the next round is normal.
# --collect-team-batch is the same rule inside a batch round (PAD_CLAIM_BATCH=1): every claim of the round, the no-holder coins' included,
# goes into ONE Squads batch and the owner approves once (owner choice 2026-11-16). Like --batch it holds only the surplus, and the batch
# flag must ride along on any resume of that round for the same reason as above.
# --batch-pay-everyone is the batch round with the normal team share and every holder minimum dropped to 1 zat: closed token accounts
# are reopened (the keeper pays the account fee, 1,488,440 lamports each) and the shielded swap runs under its floor (owner choice 2026-11-23).
# The shielded swap has TWO floors: PAD_SHIELDED_MIN_SWAP_ZATS (the round's policy) and PAD_SWAP_MIN_ZATS (the bridge adapter's guard).
# Dropping only the first left 596,952 zats of shielded shares carried on 2026-11-23; --batch-pay-everyone now drops both.
# --pay-carried is a plain round (claims nothing new, no Squads proposal) with every minimum dropped, to pay rows a round carried.
# shellcheck source=/dev/null
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/round.sh snarks|snarksm [--samples|--take|--collect-team|--collect-team-batch|--batch|--batch-closed|--batch-pay-everyone|--pay-carried|--batch-team-bps N]" >&2; exit 2 ;; esac
RUN="sudo /opt/$INSTANCE/repo/ops/svc-run.sh"
case "${2:-}" in
  --samples) CMD="$RUN /opt/snarks/bin/bun scripts/samples.ts" ;;
  --take) CMD="$RUN /opt/snarks/bin/bun scripts/samples.ts --take" ;;
  --all-holders) CMD="$RUN /usr/bin/env PAD_TEAM_SHARE_BPS=0 PAD_HELD_CLAIM_KINDS=damm_position,surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --team-bps) [[ "${3:-}" =~ ^[0-9]{1,4}$ ]] || { echo "usage: ops/round.sh snarksm --team-bps <0-6875> [wallet,wallet,...]" >&2; exit 2; }
    [[ "${4:-}" =~ ^[1-9A-HJ-NP-Za-km-z,]*$ ]] || { echo "exclude list must be comma-separated base58 wallets" >&2; exit 2; }
    CMD="$RUN /usr/bin/env PAD_TEAM_SHARE_BPS=$3 PAD_EXCLUDE_OWNERS=${4:-} PAD_DUST_FLOOR_ZATS=1 PAD_NEW_ACCOUNT_MIN_ZATS=1 PAD_PAY_CLOSED_ACCOUNTS=1 PAD_SHIELDED_MIN_PER_HOLDER_ZATS=1 PAD_SHIELDED_MIN_SWAP_ZATS=1 PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --all-holders-full) CMD="$RUN /usr/bin/env PAD_TEAM_SHARE_BPS=0 PAD_NEW_ACCOUNT_MIN_ZATS=1 /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --pay-everyone) CMD="$RUN /usr/bin/env PAD_TEAM_SHARE_BPS=0 PAD_NEW_ACCOUNT_MIN_ZATS=1 PAD_PAY_CLOSED_ACCOUNTS=1 PAD_SHIELDED_MIN_PER_HOLDER_ZATS=1 PAD_SHIELDED_MIN_SWAP_ZATS=1 /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --batch) CMD="$RUN /usr/bin/env PAD_CLAIM_BATCH=1 PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --batch-closed) CMD="$RUN /usr/bin/env PAD_CLAIM_BATCH=1 PAD_PAY_CLOSED_ACCOUNTS=1 PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --batch-pay-everyone) CMD="$RUN /usr/bin/env PAD_CLAIM_BATCH=1 PAD_DUST_FLOOR_ZATS=1 PAD_NEW_ACCOUNT_MIN_ZATS=1 PAD_PAY_CLOSED_ACCOUNTS=1 PAD_SHIELDED_MIN_PER_HOLDER_ZATS=1 PAD_SHIELDED_MIN_SWAP_ZATS=1 PAD_SWAP_MIN_ZATS=1 PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --pay-carried) CMD="$RUN /usr/bin/env PAD_DUST_FLOOR_ZATS=1 PAD_NEW_ACCOUNT_MIN_ZATS=1 PAD_PAY_CLOSED_ACCOUNTS=1 PAD_SHIELDED_MIN_PER_HOLDER_ZATS=1 PAD_SHIELDED_MIN_SWAP_ZATS=1 PAD_SWAP_MIN_ZATS=1 PAD_HELD_CLAIM_KINDS=damm_position,surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --batch-team-bps) [[ "${3:-}" =~ ^[0-9]{1,4}$ ]] || { echo "usage: ops/round.sh snarksm --batch-team-bps <0-6875>" >&2; exit 2; }
    CMD="$RUN /usr/bin/env PAD_CLAIM_BATCH=1 PAD_TEAM_SHARE_BPS=$3 PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --collect-team) CMD="$RUN /usr/bin/env PAD_NO_HOLDER_FEES=team PAD_HELD_CLAIM_KINDS=damm_position,surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  --collect-team-batch) CMD="$RUN /usr/bin/env PAD_CLAIM_BATCH=1 PAD_NO_HOLDER_FEES=team PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  "") CMD="$RUN /usr/bin/env PAD_HELD_CLAIM_KINDS=damm_position,surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  *) echo "usage: ops/round.sh snarks|snarksm [--samples|--take|--collect-team|--collect-team-batch|--batch|--batch-closed|--batch-pay-everyone|--pay-carried|--batch-team-bps N]" >&2; exit 2 ;;
esac
# Gate (2026-11-16): the server runs what ops/update-instance.sh last deployed, not this checkout. `env` passes a PAD_* name the
# server's engine never reads without a word, so the round runs as if the flag were absent (seen 2026-11-16: --collect-team-batch
# on a server at 4e63afd ran as --batch and opened Squads #67 as a plain batch). Every PAD_* name on the command line must appear
# in the server's engine/src, or the round is refused. Read-only; nothing is written on the server.
# `|| true`: with no PAD_ flag (--samples, --take) grep exits 1 and pipefail killed the script silently (2026-11-17, a --take did nothing).
FLAGS=$(printf '%s\n' "$CMD" | { /usr/bin/grep -o 'PAD_[A-Z_]*=' || true; } | tr -d = | sort -u | tr '\n' ' ')
if [ -n "$FLAGS" ]; then
  UNKNOWN=$(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$HOST" "cd /opt/$INSTANCE/repo/engine/src && for v in $FLAGS; do grep -rq \"\$v\" . || printf '%s ' \"\$v\"; done; printf '@%s' \"\$(cat ../../.commit 2>/dev/null)\"")
  SERVER_COMMIT="${UNKNOWN##*@}"; UNKNOWN="${UNKNOWN%@*}"
  [ -z "${UNKNOWN// }" ] || { echo "round.sh: refused, the server runs ${SERVER_COMMIT:-an unknown commit} and its engine does not read: ${UNKNOWN}(deploy first: bash ops/update-instance.sh $INSTANCE)" >&2; exit 1; }
fi
# Gate (2026-11-07, ops/PAYOUTS.md): a paying round starts only after the read-only preflight passes. Samples never pay.
# PAYOUT_PREFLIGHT=skip bypasses it and needs the owner's go in the same chat; the skip is printed so it is on the record.
case "${2:-}" in
  --samples|--take) ;;
  *) if [ "${PAYOUT_PREFLIGHT:-run}" = skip ]; then echo "round.sh: PREFLIGHT SKIPPED by PAYOUT_PREFLIGHT=skip" >&2
     else bash "$(dirname "$HOST_CONF")/payout-preflight.sh" "$INSTANCE" || { echo "round.sh: refused, the preflight failed (fix the FAIL lines, ops/PAYOUTS.md)" >&2; exit 1; }; fi ;;
esac
exec ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$HOST" "$CMD"
