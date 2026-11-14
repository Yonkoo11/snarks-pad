#!/usr/bin/env bash
# Read-only: says whether the instance's engine.env (the non-secret env file) sets TEAM_WALLET to the wallet in ops/team-wallet.pub.
# Prints one word per check and never any value from the file. Run from this machine: `bash ops/check-team-wallet.sh snarksm`.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
set -uo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/check-team-wallet.sh snarks|snarksm" >&2; exit 2 ;; esac
WALLET="$(tr -d '[:space:]' < "$HERE/team-wallet.pub")"
case "$WALLET" in *[!1-9A-HJ-NP-Za-km-z]*|"") echo "ops/team-wallet.pub is not a plain address" >&2; exit 2 ;; esac
REMOTE="F=/etc/${INSTANCE}/engine.env; echo \"lines setting TEAM_WALLET: \$(sudo -n grep -c '^TEAM_WALLET=' \$F)\"; echo \"lines equal to the team wallet: \$(sudo -n grep -c '^TEAM_WALLET=${WALLET}\$' \$F)\"; echo \"commented-out TEAM_WALLET lines: \$(sudo -n grep -c '^#.*TEAM_WALLET' \$F)\""
ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$REMOTE"
echo "ssh exit: $?"
