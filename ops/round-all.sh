#!/usr/bin/env bash
# Like ops/round.sh, but the DAMM position is NOT held: this round claims it (a Squads proposal the owner must approve first).
# Only the partner surplus stays held (71 zats, would add a pointless approval). Run: `bash ops/round-all.sh snarksm`.
# Money moves when this runs: holders are paid from the keeper, the claim needs a Squads approval. Run it yourself.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/round-all.sh snarks|snarksm" >&2; exit 2 ;; esac
CMD="sudo /opt/$INSTANCE/repo/ops/svc-run.sh /usr/bin/env PAD_HELD_CLAIM_KINDS=surplus /opt/snarks/bin/bun scripts/epoch.ts"
exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$CMD"
