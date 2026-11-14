#!/usr/bin/env bash
# What one wallet got from the mainnet payout rounds, read from the keeper's database over read-only ssh:
#   bash ops/payout-lookup.sh <solana wallet>
# Prints the wallet's share per round and coin, every payout row (sent, or carried and why), and what it carries today.
# Read-only (sqlite3 -readonly). Written 2026-10-12 to answer "I didn't get my ZEC" without guessing.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
W="${1:?usage: ops/payout-lookup.sh <solana wallet>}"
[[ "$W" =~ ^[1-9A-HJ-NP-Za-km-z]{32,44}$ ]] || { echo "not a Solana address" >&2; exit 2; }
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
D=/var/lib/snarksm/data/mainnet.sqlite
exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "sudo -n sqlite3 -readonly -header $D \"
select 'share' what, epochId, mint, amountZats from epoch_coin_shares where wallet='$W';
select 'payout' what, epochId, kind, amountZats, coalesce(sig,'(not sent)') sig, coalesce(sentAt,'') sentAt from payouts where wallet='$W';
select 'carry' what, kind, amountZats from carry where wallet='$W';\""
