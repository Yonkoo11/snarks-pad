#!/usr/bin/env bash
# One-off team top-up round (owner decision 2026-10-14: holders get ~0.1 ZEC, the extra comes out of the team share).
#   bash ops/topup.sh start   stops the keeper, then runs a round that claims the DAMM position with the team share lowered
#   (approve the Squads proposal it prints)
#   bash ops/topup.sh finish  runs the round again with the same split; restarts the keeper once nothing is waiting
#   bash ops/topup.sh abort   restarts the keeper only
# The keeper is stopped in between because its 15-minute resume would finish the approved claim with the normal 8750 split.
# PAD_TEAM_SHARE_BPS=4300 (owner 2026-10-14: holders ~0.15 ZEC): 26.44M zats claimable at 17:50 UTC (SNARKS 24.56M + small coins 1.87M), holders 57% = ~0.1507 ZEC. The split is applied at finish, when the claim lands.
# PAD_NEW_ACCOUNT_MIN_ZATS=0 (owner 2026-10-14): the keeper pays the ZEC account rent for every share it sends (5,000 zats floor still applies): 19 more wallets, ~0.039 SOL rent.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
ROUND="sudo /opt/snarksm/repo/ops/svc-run.sh /usr/bin/env PAD_HELD_CLAIM_KINDS=surplus PAD_TEAM_SHARE_BPS=4300 PAD_NEW_ACCOUNT_MIN_ZATS=0 /opt/snarks/bin/bun scripts/epoch.ts"
START_KEEPER="sudo systemctl start snarksm-keeper.service && echo keeper restarted"
# Used once, 2026-10-14 (epoch-1791996068652). A rerun would pay the 4300 split again, so start/finish need TOPUP_OK=yes.
case "${1:-}" in start|finish) [ "${TOPUP_OK:-}" = yes ] || { echo "topup.sh was a one-off (2026-10-14, team share 4300). Set TOPUP_OK=yes only for a new owner-approved top-up." >&2; exit 2; } ;; esac
case "${1:-}" in
  start) exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "sudo systemctl stop snarksm-keeper.service && echo keeper stopped && $ROUND" ;;
  finish) exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$ROUND 2>&1 | tee /tmp/topup-finish.log; if ! grep -Eq 'status (ok|partial|fallback_solana) ' /tmp/topup-finish.log; then echo 'round not paid yet: keeper left stopped; approve anything pending and run finish again'; else $START_KEEPER; fi" ;;
  abort) exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$START_KEEPER" ;;
  *) echo "usage: ops/topup.sh start|finish|abort" >&2; exit 2 ;;
esac
