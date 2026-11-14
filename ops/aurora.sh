#!/usr/bin/env bash
# Puts the Aurora key on an instance's server and restarts its keeper and API. The key comes from the environment,
# never from a file in this repo, and is sent over ssh stdin so it is not in any process list on the server:
#   AK=<key> bash ops/aurora.sh snarks      (test site)      AK=<key> bash ops/aurora.sh snarksm   (mainnet)
# Prints how many AURORA_API_KEY lines the file has (expected 1) and whether both services are active.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
INSTANCE="${1:-}"; case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: AK=<key> ops/aurora.sh snarks|snarksm" >&2; exit 2 ;; esac
[[ "${AK:-}" =~ ^[A-Za-z0-9-]{20,80}$ ]] || { echo "set AK to the Aurora key" >&2; exit 2; }
P="/etc/$INSTANCE/secrets.env"
printf 'AURORA_API_KEY=%s\n' "$AK" | ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" \
  "sudo sh -c 'umask 077; grep -v ^AURORA_API_KEY= $P > $P.tmp; cat >> $P.tmp; cat $P.tmp > $P; rm $P.tmp; grep -c ^AURORA_API_KEY= $P' && sudo systemctl restart $INSTANCE-keeper $INSTANCE-api && sudo systemctl is-active $INSTANCE-keeper $INSTANCE-api"
