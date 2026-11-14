#!/usr/bin/env bash
# Size-limit follow-up to run.sh. Run AFTER `./run.sh 100` while its zebrad/zainod
# are still up (it reuses the funded operator and the 100 recipient wallets r0..r99).
# Pays N outputs (round-robin over the default UAs of r0..r99) in ONE pay call,
# then checks each wallet received exactly the sum sent to its addresses.
# Usage: ./limit.sh N
set -euo pipefail
N="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
W="$HERE/work"; DT="$W/bin/zcash-devtool"; SERVER="127.0.0.1:8137"; RPC="http://127.0.0.1:18232"
export RUST_LOG=warn
EVID="$HERE/evidence/limit-N${N}-$(date -u +%Y%m%dT%H%M%SZ).txt"
BURN="uregtest1efxggx6lduhm2fx5lnrhxv7h7kpztlpa3ahf3n4w0q0zj5epj4av9xjq6ljsja3xk8z7rzd067kc7mgpy9448rdfzpfjz5gq389zdmpgnk6rp4ykk0xk6cmqw6zqcrnmsuaxv3yzsvcwsd4gagtalh0uzrdvy03nhmltjz2eu0232qlcs0zvxuqyut73yucd9gy5jaudnyt7yqhgpqv"
log() { echo "$*" | tee -a "$EVID"; }
rpc() { curl -s -m 900 -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":$2}" "$RPC"; }
tip() { rpc getblockcount '[]' | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"])'; }
sync_to() { for _ in $(seq 1 30); do "$DT" wallet -w "$1" sync -s "$SERVER" >/dev/null 2>&1
  h=$("$DT" wallet -w "$1" balance 2>/dev/null | awk '/Height:/{print $2}'); [ "${h:-0}" -ge "$2" ] && return 0; sleep 1; done; exit 1; }

rpc generatetoaddress "[10,\"$BURN\"]" >/dev/null   # confirm any change from a previous payout
T=$(tip); sync_to "$W/wallets/operator" "$T"
declare -a EXP; for k in $(seq 0 99); do EXP[$k]=0; done
URI="zcash:?"
declare -a UAS
for k in $(seq 0 99); do UAS[$k]=$("$DT" wallet -w "$W/wallets/r$k" list-addresses 2>/dev/null | awk '/Default Address/{print $3}'); done
for j in $(seq 0 $((N - 1))); do
  k=$((j % 100))
  UA="${UAS[$k]}"   # same default UA reused: one wallet can only reserve ~10 fresh UAs (transparent gap limit)
  Z=$((20000 + j)); EXP[$k]=$((EXP[$k] + Z))
  AMT=$(python3 -c "print(f'{$Z/1e8:.8f}'.rstrip('0').rstrip('.'))")
  if [ "$j" -eq 0 ]; then URI+="address=$UA&amount=$AMT"; else URI+="&address.$j=$UA&amount.$j=$AMT"; fi
done
log "limit run N=$N payments over 100 wallets, URI ${#URI} chars"
T0=$(python3 -c 'import time;print(time.time())')
set +e
OUT=$("$DT" wallet -w "$W/wallets/operator" pay -i "$W/wallets/operator.identity.age" \
  --payment-uri "$URI" --target-note-count 1 --disable-confirmation -s "$SERVER" 2>&1)
RC=$?
set -e
T1=$(python3 -c 'import time;print(time.time())')
log "pay exit code $RC, wall time $(python3 -c "print(round($T1-$T0,2))") s"
if [ $RC -ne 0 ]; then log "pay output tail:"; echo "$OUT" | tail -5 | cut -c1-400 | tee -a "$EVID"; exit 0; fi
TXID=$(echo "$OUT" | tail -1); log "txid: $TXID"
rpc generatetoaddress "[1,\"$BURN\"]" >/dev/null
rpc getrawtransaction "[\"$TXID\",1]" | python3 -c '
import sys,json; r=json.load(sys.stdin)
if r.get("error"): print("getrawtransaction error:", r["error"]); sys.exit()
t=r["result"]; o=t.get("ironwood") or {}
h=t.get("height"); sz=t.get("size"); n=len(o.get("actions",[])); vb=o.get("valueBalanceZat")
print(f"mined height {h}, size {sz} bytes, ironwood actions {n}, valueBalanceZat (fee) {vb}")' | tee -a "$EVID"
T=$(tip); OK=0
for k in $(seq 0 99); do
  sync_to "$W/wallets/r$k" "$T"
  GOT=$("$DT" wallet -w "$W/wallets/r$k" list-tx 2>/dev/null | python3 -c '
import sys,re; b=sys.stdin.read().split(sys.argv[1],1)
if len(b)<2: print(0); sys.exit()
body=re.split(r"\n[0-9a-f]{64}\n", b[1])[0]
print(sum(round(float(m.group(1))*1e8) for m in re.finditer(r"\(Ironwood\)\s*\n\s*Value:\s*([0-9.]+) REG\s*\n\s*Received by account", body)))' "$TXID")
  [ "$GOT" -eq "${EXP[$k]}" ] && OK=$((OK + 1)) || echo "r$k expected ${EXP[$k]} got $GOT" >> "$EVID"
done
log "wallets whose received total in $TXID matches exactly: $OK / 100"
