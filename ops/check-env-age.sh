#!/usr/bin/env bash
# Read-only: prints when the instance's engine.env last changed and when its services last started. No file contents. Run: `bash ops/check-env-age.sh snarksm`.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
set -uo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/check-env-age.sh snarks|snarksm" >&2; exit 2 ;; esac
REMOTE="echo \"engine.env changed: \$(sudo -n stat -c '%y' /etc/${INSTANCE}/engine.env)\"; for u in ${INSTANCE}-keeper ${INSTANCE}-api ${INSTANCE}; do t=\$(systemctl show \$u -p ActiveEnterTimestamp --value 2>/dev/null); [ -n \"\$t\" ] && echo \"\$u started: \$t\"; done; echo \"now: \$(date -u '+%F %T UTC')\""
ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$REMOTE"
echo "ssh exit: $?"
