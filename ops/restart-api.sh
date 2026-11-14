#!/usr/bin/env bash
# Restarts an instance's API on the server so it picks up a new secrets-api.env. Usage: ops/restart-api.sh snarksm
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; . "$HOST_CONF"
set -euo pipefail
I="${1:?usage: ops/restart-api.sh <snarks|snarksm>}"
ssh -o BatchMode=yes "$SNARKS_HOST" "sudo systemctl restart $I-api && systemctl is-active $I-api"
