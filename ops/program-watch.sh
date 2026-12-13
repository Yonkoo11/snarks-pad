#!/usr/bin/env bash
# Read-only: when was each Meteora / Squads program last redeployed? Compares to ops/program-baseline.json and exits 1 on a change,
# so the Meteora test lane (engine/test dbc-live, dbc-config, squads-live) is rerun before anything else trusts old results.
# Why: DAMM v2 and DBC were redeployed 2026-10-15/16, nine days after our full-chain lane last ran (ai/research/meteora/integration-audit.md).
#   bash ops/program-watch.sh          check against the baseline
#   bash ops/program-watch.sh --accept record today's slots as the new baseline (after the lane has passed)
# RPC: SOLANA_RPC_URL if set, else the public mainnet endpoint. No key is read or printed. Needs curl and jq.
set -uo pipefail
cd "$(dirname "$0")"
RPC="${SOLANA_RPC_URL:-https://api.mainnet-beta.solana.com}"
BASE=program-baseline.json
PROGRAMS='{"dbc":"dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN","cp-amm":"cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG","squads-v4":"SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf","zap":"zapvX9M3uf5pvy4wRPAbQgdQsM1xmuiFnkfHKPvwMiz"}'
rpc() { curl -sS --max-time 20 -H 'content-type: application/json' -d "$1" "$RPC"; }
now='{}'
for name in $(jq -r 'keys[]' <<<"$PROGRAMS"); do
  id=$(jq -r --arg n "$name" '.[$n]' <<<"$PROGRAMS")
  pd=$(rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getAccountInfo\",\"params\":[\"$id\",{\"encoding\":\"jsonParsed\"}]}" | jq -r '.result.value.data.parsed.info.programData // empty')
  [ -z "$pd" ] && { echo "$name: cannot read the program account (RPC or wrong id)"; exit 2; }
  slot=$(rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getAccountInfo\",\"params\":[\"$pd\",{\"encoding\":\"jsonParsed\"}]}" | jq -r '.result.value.data.parsed.info.slot // empty')
  [ -z "$slot" ] && { echo "$name: cannot read the program data account"; exit 2; }
  now=$(jq -c --arg n "$name" --argjson s "$slot" '. + {($n): $s}' <<<"$now")
done
echo "last deploy slots now: $now"
if [ "${1:-}" = "--accept" ]; then jq . <<<"$now" > "$BASE"; echo "baseline written to ops/$BASE"; exit 0; fi
[ -f "$BASE" ] || { echo "no baseline: run with --accept after the Meteora lane passes"; exit 2; }
if [ "$(jq -S -c . "$BASE")" = "$(jq -S -c . <<<"$now")" ]; then echo "no program changed since the baseline"; exit 0; fi
echo "CHANGED since baseline:"; jq -n --slurpfile a "$BASE" --argjson b "$now" '$b | to_entries[] | select(.value != $a[0][.key]) | "\(.key): \($a[0][.key]) -> \(.value)"' -r
exit 1
