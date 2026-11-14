#!/usr/bin/env bash
# Read-only: says whether the keeper log is readable, how many lines it has, and prints the last epoch and team/skip/carry lines. Changes nothing.
# Run from this machine: `bash ops/team-log.sh snarksm`. The remote part is one string, so a terminal cannot wrap and split it.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -uo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/team-log.sh snarks|snarksm" >&2; exit 2 ;; esac
REMOTE="L=\$(sudo -n journalctl -u ${INSTANCE}-keeper --since '-72 hours' --no-pager 2>&1); echo \"log lines: \$(printf '%s\n' \"\$L\" | wc -l)\"; echo '--- first line:'; printf '%s\n' \"\$L\" | head -1 | cut -c1-200; echo '--- team/skipped/carried:'; printf '%s\n' \"\$L\" | grep -i -E 'team|skipped|carried' | cut -c1-300 | tail -20; echo '--- last epoch lines:'; printf '%s\n' \"\$L\" | grep -i epoch | cut -c1-300 | tail -8"
ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$REMOTE"
echo "ssh exit: $?"
