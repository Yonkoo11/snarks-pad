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
# shellcheck source=/dev/null
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/round.sh snarks|snarksm [--samples|--take|--batch|--batch-closed|--batch-team-bps N]" >&2; exit 2 ;; esac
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
  --batch-team-bps) [[ "${3:-}" =~ ^[0-9]{1,4}$ ]] || { echo "usage: ops/round.sh snarksm --batch-team-bps <0-6875>" >&2; exit 2; }
    CMD="$RUN /usr/bin/env PAD_CLAIM_BATCH=1 PAD_TEAM_SHARE_BPS=$3 PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  "") CMD="$RUN /usr/bin/env PAD_HELD_CLAIM_KINDS=damm_position,surplus /opt/snarks/bin/bun scripts/epoch.ts" ;;
  *) echo "usage: ops/round.sh snarks|snarksm [--samples|--take|--batch|--batch-closed|--batch-team-bps N]" >&2; exit 2 ;;
esac
# Gate (2026-11-07, ops/PAYOUTS.md): a paying round starts only after the read-only preflight passes. Samples never pay.
# PAYOUT_PREFLIGHT=skip bypasses it and needs the owner's go in the same chat; the skip is printed so it is on the record.
case "${2:-}" in
  --samples|--take) ;;
  *) if [ "${PAYOUT_PREFLIGHT:-run}" = skip ]; then echo "round.sh: PREFLIGHT SKIPPED by PAYOUT_PREFLIGHT=skip" >&2
     else bash "$(dirname "$HOST_CONF")/payout-preflight.sh" "$INSTANCE" || { echo "round.sh: refused, the preflight failed (fix the FAIL lines, ops/PAYOUTS.md)" >&2; exit 1; }; fi ;;
esac
exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$CMD"
