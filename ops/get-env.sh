#!/usr/bin/env bash
# Prints one setting from an instance's engine env file on the server (or says it is not set). Read-only:
#   bash ops/get-env.sh            (no arguments = snarksm, PAD_TEAM_SHARE_BPS)
# Short on purpose (the owner's prompt wraps long lines into separate commands, see ops/set-env.sh). Only names listed below.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-snarksm}"; NAME="${2:-PAD_TEAM_SHARE_BPS}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/get-env.sh snarks|snarksm NAME" >&2; exit 2 ;; esac
case "$NAME" in PAD_TEAM_SHARE_BPS|TEAM_WALLET|PAD_SWAP_MAX_ZATS|TEAM_SHIELDED_MAX_ZATS) ;; *) echo "only PAD_TEAM_SHARE_BPS, TEAM_WALLET, PAD_SWAP_MAX_ZATS and TEAM_SHIELDED_MAX_ZATS can be read with this script" >&2; exit 2 ;; esac
P="/etc/$INSTANCE/engine.env"
exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "sudo sh -c \"grep '^$NAME=' $P || echo '$NAME is not set'\""
