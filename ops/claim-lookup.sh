#!/usr/bin/env bash
# What the keeper recorded for one round's fee claims, read from the keeper's database over read-only ssh:
#   bash ops/claim-lookup.sh <epoch id>
# Prints every claim row (coin, kind, phase, status, the signature it measured, its Squads reference, the ZEC it credited)
# and the round's batch note. Read-only (sqlite3 -readonly). Written 2026-11-07 to answer "the pad says claimed, the
# chain shows no claim" from the record instead of from memory.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
E="${1:?usage: ops/claim-lookup.sh <epoch id>}"
[[ "$E" =~ ^epoch-[0-9]{1,16}$ ]] || { echo "not an epoch id (epoch-<digits>)" >&2; exit 2; }
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
D=/var/lib/snarksm/data/mainnet.sqlite
exec ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "sudo -n sqlite3 -readonly -header $D \"
select 'claim' what, mint, kind, phase, status, sig, ref, coalesce(amountZats,'') amountZats, at from claim_progress where epochId='$E';
select 'batch' what, key, value from meta where key='squads_batch:$E';
select 'epoch' what, id, status, harvestedZats, feeZats, coinMints from epochs where id='$E';\""
