#!/usr/bin/env bash
# Short form of ops/deploy-code.sh for the mainnet instance (the owner's prompt wraps long lines into separate commands).
#   bash ops/deploy-mainnet.sh dry     checks everything, changes nothing
#   bash ops/deploy-mainnet.sh go      deploys this checkout's saved HEAD (rollback copies first)
# It reads the commit the server runs and hands it to deploy-code.sh, which refuses if any server file differs from that commit.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
set -euo pipefail
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
case "${1:-}" in dry) FLAG="--dry" ;; go) FLAG="" ;; *) echo "usage: ops/deploy-mainnet.sh dry|go" >&2; exit 2 ;; esac
RUNNING="$(ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" cat /opt/snarksm/repo/.commit | tr -d '[:space:]')"
[[ "$RUNNING" =~ ^[0-9a-f]{7,40}$ ]] || { echo "could not read the server's commit; nothing changed" >&2; exit 1; }
echo "server runs $RUNNING"
exec bash "$HERE/deploy-code.sh" snarksm "$RUNNING" $FLAG
