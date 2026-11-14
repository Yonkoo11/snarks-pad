#!/usr/bin/env bash
# F-032/F-034 probe: one Zcash tx paying N distinct unified addresses from the Ironwood pool (NU6.3),
# on a private regtest chain (zebrad + zainod + zcash-devtool light wallets).
#
# Usage: ./run.sh [N]        (default N=20)
# Needs binaries in work/bin (see README.md for the build commands).
# Wipes work/wallets, work/logs and the regtest chain each run. Keys made here
# are throwaway regtest keys and live only in work/ (gitignored).
set -euo pipefail

N="${1:-20}"
HERE="$(cd "$(dirname "$0")" && pwd)"
W="$HERE/work"
BIN="$W/bin"
DT="$BIN/zcash-devtool"
SERVER="127.0.0.1:8137"
export RUST_LOG=warn
RPC="http://127.0.0.1:18232"
HEIGHTS="$HERE/config/activation-heights.toml"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
EVID="$HERE/evidence/run-N${N}-${STAMP}.txt"
mkdir -p "$HERE/evidence"

log() { echo "$*" | tee -a "$EVID"; }
rpc() {
  curl -s -m 900 -H 'content-type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":$2}" "$RPC"
}
dt() { "$DT" "$@" 2> >(grep -v ' INFO ' >&2); }
default_ua() { dt wallet -w "$1" list-addresses | awk '/Default Address/{print $3}'; }

stop_nodes() {
  pkill -f "zainod start -c .*config/zainod.toml" 2>/dev/null || true
  pkill -f "zebrad -c .*config/zebrad.toml" 2>/dev/null || true
  sleep 2
}
wait_rpc() {
  for _ in $(seq 1 60); do rpc getblockcount '[]' | grep -q result && return 0; sleep 1; done
  echo "zebrad RPC did not come up" >&2; exit 1
}
wait_zaino_height() { # wait until zainod serves height >= $1
  for _ in $(seq 1 120); do
    h=$(dt wallet -w "$W/wallets/operator" get-info -s "$SERVER" 2>/dev/null \
        | python3 -c 'import sys,json;print(json.load(sys.stdin).get("chain_tip_height",0))' 2>/dev/null || echo 0)
    [ "${h:-0}" -ge "$1" ] && return 0; sleep 1
  done
  echo "zainod did not reach height $1" >&2; exit 1
}
wait_zaino_up() {
  for _ in $(seq 1 60); do grep -q "Zaino Indexer started successfully" "$W/logs/zainod.log" 2>/dev/null && return 0; sleep 1; done
  echo "zainod did not come up" >&2; exit 1
}

# 1. Fresh chain + indexer ------------------------------------------------------
stop_nodes
rm -rf "$W/wallets" "$W/logs"; mkdir -p "$W/wallets" "$W/logs"
( cd "$W" && nohup env -u RUST_LOG "$BIN/zebrad" -c "$HERE/config/zebrad.toml" start > logs/zebrad.log 2>&1 & )
wait_rpc
( cd "$W" && nohup env -u RUST_LOG "$BIN/zainod" start -c "$HERE/config/zainod.toml" > logs/zainod.log 2>&1 & )
wait_zaino_up
log "F-032 run N=$N at $STAMP ($("$BIN/zebrad" --version), $("$BIN/zainod" --version 2>&1 | head -1))"

# Coinbase for block 1 goes to Zebra's hard-coded regtest example UA (nobody's
# key here); a light wallet needs height >= 1 to pick a birthday.
BURN="uregtest1efxggx6lduhm2fx5lnrhxv7h7kpztlpa3ahf3n4w0q0zj5epj4av9xjq6ljsja3xk8z7rzd067kc7mgpy9448rdfzpfjz5gq389zdmpgnk6rp4ykk0xk6cmqw6zqcrnmsuaxv3yzsvcwsd4gagtalh0uzrdvy03nhmltjz2eu0232qlcs0zvxuqyut73yucd9gy5jaudnyt7yqhgpqv"
rpc generatetoaddress "[1,\"$BURN\"]" > /dev/null
sleep 3

# 2. Operator wallet, funded by shielded coinbase (Ironwood) ---------------------
# zainod can lag the node by a few seconds; init hangs or errors until it has
# indexed block 1, so retry with a timeout.
init_wallet() { # $1 = name
  for _ in $(seq 1 10); do
    rm -rf "$W/wallets/$1"
    timeout 30 "$DT" wallet -w "$W/wallets/$1" init --name "$1" -i "$W/wallets/$1.identity.age" \
      -n regtest --activation-heights "$HEIGHTS" -s "$SERVER" < /dev/null > "$W/logs/init-$1.log" 2>&1 \
      && [ -f "$W/wallets/$1/data.sqlite" ] && return 0
    sleep 3
  done
  echo "wallet init failed for $1" >&2; exit 1
}
init_wallet operator
OP="$(default_ua "$W/wallets/operator")"
FUND_BLOCKS=$(( (N / 150) + 2 ))   # 6.25 REG per block, far more than needed
rpc generatetoaddress "[$FUND_BLOCKS,\"$OP\"]" > /dev/null
rpc generatetoaddress "[100,\"$BURN\"]" > /dev/null          # coinbase maturity
TIP=$(rpc getblockcount '[]' | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"])')
wait_zaino_height "$TIP"
dt wallet -w "$W/wallets/operator" sync -s "$SERVER" > /dev/null
log "operator funded: $(dt wallet -w "$W/wallets/operator" balance | grep 'Ironwood Spendable' | xargs)"

# 3. N recipient wallets, each its own seed and wallet DB ----------------------
URI="zcash:?"
declare -a EXPECT
for i in $(seq 0 $((N - 1))); do
  init_wallet "r$i"
  UA="$(default_ua "$W/wallets/r$i")"
  ZATS=$(( 100000 + i * 1000 ))                # distinct amount per recipient
  EXPECT[$i]=$ZATS
  AMT=$(python3 -c "print(f'{$ZATS/1e8:.8f}'.rstrip('0').rstrip('.'))")
  if [ "$i" -eq 0 ]; then URI+="address=$UA&amount=$AMT"; else URI+="&address.$i=$UA&amount.$i=$AMT"; fi
done
log "recipients: $N wallets initialised, ZIP-321 URI length ${#URI} chars"

# 4. ONE transaction to all N ----------------------------------------------------
T0=$(python3 -c 'import time;print(time.time())')
PAYOUT="$(dt wallet -w "$W/wallets/operator" pay -i "$W/wallets/operator.identity.age" \
  --payment-uri "$URI" --target-note-count 1 --disable-confirmation -s "$SERVER")"
T1=$(python3 -c 'import time;print(time.time())')
echo "$PAYOUT" > "$W/logs/pay.log"
TXID="$(echo "$PAYOUT" | tail -1)"
log "pay (propose+build+prove+broadcast) wall time: $(python3 -c "print(round($T1-$T0,2))") s"
log "txid: $TXID"

# 5. Mine it, inspect it on the node --------------------------------------------
rpc generatetoaddress "[1,\"$BURN\"]" > /dev/null
rpc getrawtransaction "[\"$TXID\",1]" > "$W/logs/tx.json"
python3 - "$W/logs/tx.json" <<'PY' | tee -a "$EVID"
import json, sys
r = json.load(open(sys.argv[1]))
if "error" in r and r["error"]:
    print("getrawtransaction error:", r["error"]); sys.exit(1)
t = r["result"]
orch = t.get("ironwood", {}) or {}
acts = orch.get("actions", [])
vb = orch.get("valueBalanceZat", orch.get("valueBalance"))
old = (t.get("orchard", {}) or {}).get("actions", [])
print(f"mined in block height: {t.get('height')}  confirmations: {t.get('confirmations')}")
print(f"tx version: {t.get('version')}  size bytes: {t.get('size')}")
print(f"transparent vin/vout: {len(t.get('vin', []))}/{len(t.get('vout', []))}  "
      f"sapling spends/outputs: {len(t.get('vShieldedSpend', []))}/{len(t.get('vShieldedOutput', []))}")
print(f"ironwood actions: {len(acts)}  (old-pool orchard actions: {len(old)})")
print(f"ironwood valueBalanceZat (= fee, shielded->shielded): {vb}")
print(f"ZIP-317 fee for {len(acts)} actions: {5000*max(2,len(acts))}")
PY

# 6. Every recipient syncs its own wallet and reports what it sees ---------------
tip() { rpc getblockcount '[]' | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"])'; }
sync_to() { # $1 wallet dir, $2 height: zainod can lag, so sync until the wallet reaches it
  for _ in $(seq 1 30); do
    dt wallet -w "$1" sync -s "$SERVER" > /dev/null
    h=$(dt wallet -w "$1" balance | awk '/Height:/{print $2}')
    [ "${h:-0}" -ge "$2" ] && return 0; sleep 1
  done
  echo "wallet $1 did not reach height $2" >&2; exit 1
}
note_value() { # $1 wallet dir -> zats of Ironwood notes this wallet received in $TXID
  dt wallet -w "$1" list-tx | python3 -c '
import sys, re
txid = sys.argv[1]; blk = sys.stdin.read().split(txid, 1)
if len(blk) < 2: print(0); sys.exit()
body = re.split(r"\n[0-9a-f]{64}\n", blk[1])[0]
tot = 0
for m in re.finditer(r"\(Ironwood\)\s*\n\s*Value:\s*([0-9.]+) REG\s*\n\s*Received by account", body):
    tot += round(float(m.group(1)) * 1e8)
print(tot)' "$TXID"
}
T=$(tip)
DET=0
for i in $(seq 0 $((N - 1))); do
  sync_to "$W/wallets/r$i" "$T"
  GOTZ=$(note_value "$W/wallets/r$i")
  if [ "$GOTZ" -eq "${EXPECT[$i]}" ]; then DET=$((DET + 1)); S=ok; else S=MISMATCH; fi
  echo "r$i @1 conf: expected ${EXPECT[$i]} zats, own wallet decrypted Ironwood note of $GOTZ zats in $TXID [$S]" >> "$EVID"
done
log "recipients whose own wallet found their exact Ironwood note (1 confirmation): $DET / $N"

rpc generatetoaddress "[10,\"$BURN\"]" > /dev/null   # wallet default wants >=10 confs for received notes
T=$(tip)
SPD=0
for i in $(seq 0 $((N - 1))); do
  sync_to "$W/wallets/r$i" "$T"
  GOT=$(dt wallet -w "$W/wallets/r$i" balance | awk '/Ironwood Spendable/{print $3}')
  GOTZ=$(python3 -c "print(round(float('$GOT')*1e8))")
  if [ "$GOTZ" -eq "${EXPECT[$i]}" ]; then SPD=$((SPD + 1)); S=ok; else S=MISMATCH; fi
  echo "r$i @11 confs: Ironwood spendable $GOTZ zats [$S]" >> "$EVID"
done
log "recipients showing that exact amount as Ironwood SPENDABLE (11 confirmations): $SPD / $N"
sync_to "$W/wallets/operator" "$T"
log "operator after payout: $(dt wallet -w "$W/wallets/operator" balance | grep 'Ironwood Spendable' | xargs)"
log "evidence file: $EVID"
