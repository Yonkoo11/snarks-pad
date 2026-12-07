#!/usr/bin/env bash
# Read-only gate before any payout round (ops/PAYOUTS.md). Prints PASS/WARN/FAIL lines and a verdict.
#   bash ops/payout-preflight.sh snarksm        (or snarks for devnet)
# Never opens an env or secrets file, never prints a key, never writes to the ledger. Exit 1 on any FAIL.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTANCE="${1:-snarksm}"
NU7_HEIGHT=3543405           # Zcash mainnet NU7 activation (2026-11-03)
# build-devtool.sh patches the height into the library and writes it to <tool>.nu7-height; the crate version alone cannot tell patched from unpatched
case "$INSTANCE" in
  snarksm) PORT=8789; DBFILE=mainnet.sqlite; NET=mainnet ;;
  snarks)  PORT=8787; DBFILE=devnet.sqlite;  NET=devnet ;;
  *) echo "unknown instance $INSTANCE (snarks | snarksm)" >&2; exit 2 ;;
esac
[ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
: "${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
FAILS=0; WARNS=0
pass() { echo "PASS  $*"; }
warn() { echo "WARN  $*"; WARNS=$((WARNS+1)); }
fail() { echo "FAIL  $*"; FAILS=$((FAILS+1)); }
vge() { awk -v a="$1" -v b="$2" 'BEGIN{na=split(a,x,"."); nb=split(b,y,"."); for(i=1;i<=3;i++){if((x[i]+0)>(y[i]+0))exit 0; if((x[i]+0)<(y[i]+0))exit 1} exit 0}'; }   # $1 >= $2 as versions

echo "== payout preflight: $INSTANCE ($NET), $(date -u +%FT%TZ) =="

# 1. The signing tool (shared by both instances) and the chain it must sign for.
TIP="$(curl -s --max-time 15 https://api.blockchair.com/zcash/stats | jq -r '.data.best_block_height // empty' 2>/dev/null)"
R="$(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$SNARKS_HOST" '
  B=/opt/snarks/bin/zcash-devtool
  SUM=$(sha256sum "$B" | cut -d" " -f1); PIN=$(cut -d" " -f1 "$B.sha256" 2>/dev/null)
  PROTO=$(strings "$B" | grep -o "zcash_protocol-[0-9][0-9.]*" | sort -V | tail -1 | sed "s/zcash_protocol-//")
  echo "sum=$SUM pin=$PIN proto=${PROTO:-unknown} h=$(cat "$B.nu7-height" 2>/dev/null || echo none) mtime=$(stat -c %y "$B" | cut -d. -f1)"
' 2>&1)"
SUM="$(sed -n 's/.*sum=\([0-9a-f]*\).*/\1/p' <<<"$R")"; PIN="$(sed -n 's/.*pin=\([0-9a-f]*\).*/\1/p' <<<"$R")"
PROTO="$(sed -n 's/.*proto=\([^ ]*\).*/\1/p' <<<"$R")"; TOOLH="$(sed -n 's/.* h=\([^ ]*\).*/\1/p' <<<"$R")"
if [ -z "$SUM" ]; then fail "could not read the signing tool on the server: $R"
elif [ "$SUM" != "$PIN" ]; then fail "signing tool sha256 ($SUM) differs from its pin file ($PIN); the engine refuses to run it"
else pass "signing tool matches its pin file (${SUM:0:12}…, zcash_protocol $PROTO)"; fi
if [ "$NET" = mainnet ]; then
  if [ -z "$TIP" ]; then warn "could not read the Zcash chain tip (blockchair); NU7 check skipped"
  elif [ "$TIP" -ge "$NU7_HEIGHT" ] && [ "$TOOLH" != "$NU7_HEIGHT" ]; then
    fail "chain tip $TIP is past NU7 ($NU7_HEIGHT) but the signing tool records NU7 height '$TOOLH' (zcash_protocol $PROTO): every shielded send will be rejected. Owner runs: bash ops/devtool-upgrade.sh (builds, backs up, installs, pins, restarts)"
  else pass "chain tip $TIP, signing tool zcash_protocol $PROTO knows NU7 at $TOOLH"; fi
fi

# 2. Everything that lives on the server: API view, ledger, pause file, services, health log.
S="$(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$SNARKS_HOST" "
  set -o pipefail
  T=\$(curl -s --max-time 10 http://127.0.0.1:$PORT/api/treasury)
  echo \"treasury=\$(jq -c '{paused,epochsNeedingAttention,owedZats,covered,zcashNetwork,nextEpochAt}' <<<\"\$T\" 2>/dev/null || echo unreachable)\"
  Q() { sudo -n sqlite3 -readonly /var/lib/$INSTANCE/data/$DBFILE \"\$1\" 2>&1; }
  echo \"open_epochs=\$(Q \"select group_concat(id||':'||status) from epochs where status<>'ok'\")\"
  echo \"unsent=\$(Q \"select count(*)||'/'||coalesce(sum(amountZats),0) from payouts where sig is null or sig like 'zcash-intent:%'\")\"
  echo \"unsent_epochs=\$(Q \"select group_concat(distinct epochId) from payouts where sig is null or sig like 'zcash-intent:%'\")\"
  echo \"alerts=\$(Q \"select count(*) from alerts where resolvedAt is null\")\"
  echo \"alert_kinds=\$(Q \"select group_concat(distinct kind) from alerts where resolvedAt is null\")\"
  echo \"carry=\$(Q \"select count(*)||'/'||coalesce(sum(amountZats),0) from carry\")\"
  echo \"keeper_pubkey=\$(Q \"select value from meta where key='keeper_pubkey'\")\"
  echo \"paused_file=\$(sudo -n test -f /var/lib/$INSTANCE/data/PAUSED && echo yes || echo no)\"
  echo \"api=\$(systemctl is-active $INSTANCE-api)\"
  echo \"keeper=\$(systemctl is-active $INSTANCE-keeper)\"
  echo \"stray=\$(systemctl list-units --type=service --state=running --no-legend 'run-u*.service' | awk '{print \$1}' | tr '\n' ' ')\"
  echo \"failed_units=\$(systemctl list-units --type=service --state=failed --no-legend --plain '$INSTANCE-*.service' | awk '{print \$1}' | tr '\n' ' ')\"
  echo \"health_age=\$(( \$(date +%s) - \$(sudo -n stat -c %Y /var/lib/$INSTANCE/data/keeper-health.log 2>/dev/null || echo 0) ))\"
" 2>&1)"
get() { sed -n "s/^$1=//p" <<<"$S" | head -1; }
TRE="$(get treasury)"
if [ -z "$TRE" ] || [ "$TRE" = unreachable ]; then fail "API on port $PORT did not answer ($INSTANCE-api $(get api))"
else
  [ "$(jq -r .zcashNetwork <<<"$TRE")" = "$( [ $NET = mainnet ] && echo main || echo test )" ] || warn "API on port $PORT reports zcashNetwork $(jq -r .zcashNetwork <<<"$TRE"); wrong instance port?"
  [ "$(jq -r .paused <<<"$TRE")" = false ] && pass "payouts not paused (API)" || fail "payouts are paused (API .paused)"
  NA="$(jq -r .epochsNeedingAttention <<<"$TRE")"; [ "$NA" = 0 ] && pass "no epoch needs attention (API)" || fail "$NA epoch(s) need attention (API)"
  pass "API owedZats $(jq -r .owedZats <<<"$TRE"), covered $(jq -r .covered <<<"$TRE"), next epoch $(jq -r .nextEpochAt <<<"$TRE")"
fi
[ "$(get paused_file)" = no ] && pass "no PAUSED file" || fail "PAUSED file present in /var/lib/$INSTANCE/data"
OE="$(get open_epochs)"; [ -z "$OE" ] && pass "every epoch is status ok" || warn "open epoch(s): $OE (the next round resumes them; know why before you run)"
UN="$(get unsent)"; case "$UN" in 0/*) pass "no unsent ledger rows" ;; *) warn "unsent ledger rows count/zats $UN in epoch(s) $(get unsent_epochs)" ;; esac
AL="$(get alerts)"; [ "$AL" = 0 ] && pass "no open alerts" || warn "$AL open alert(s): $(get alert_kinds)"
pass "carry table: $(get carry) (count/zats owed, not lost)"
ST="$(get stray)"; [ -z "$ST" ] && pass "no stray run-u* keeper copies" || fail "transient unit(s) running next to the real keeper: $ST (2026-10-16 lesson; stop them first)"
pass "services: api $(get api), keeper $(get keeper) (keeper inactive = rounds are manual, which is the current mode)"
FU="$(get failed_units)"; [ -z "$FU" ] && pass "no failed $INSTANCE-* units" || warn "failed unit(s): $FU (read: journalctl -u <unit> -n 20; a failed health timer hides a real problem)"
HA="$(get health_age)"; [ "$HA" -lt 7200 ] && pass "keeper health log ${HA}s old" || warn "keeper health log ${HA}s old (no automatic rounds are running)"

# 3. Keeper balances from a public RPC (no keys involved).
KP="$(get keeper_pubkey)"
if [ "$NET" = mainnet ] && [ -n "$KP" ]; then
  MINT=A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS
  BAL="$(curl -s --max-time 15 https://api.mainnet-beta.solana.com -H 'content-type: application/json' -d "[{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getBalance\",\"params\":[\"$KP\"]},{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"getTokenAccountsByOwner\",\"params\":[\"$KP\",{\"mint\":\"$MINT\"},{\"encoding\":\"jsonParsed\"}]}]")"
  # a JSON-RPC batch may come back in any order: pick each answer by its id (2026-11-08: the order flipped and the SOL check read the token list)
SOL="$(jq -r '[.[]|select(.id==1)][0].result.value // empty' <<<"$BAL")"; ZEC="$(jq -r '[[.[]|select(.id==2)][0].result.value[]?.account.data.parsed.info.tokenAmount.amount|tonumber]|add // 0' <<<"$BAL")"
  if [ -z "$SOL" ]; then warn "could not read keeper balances from public RPC"
  else
    [ "$SOL" -ge 50000000 ] && pass "keeper $KP holds $SOL lamports SOL" || fail "keeper SOL low: $SOL lamports (< 0.05 SOL); top up before a round"
    pass "keeper ZEC token balance $ZEC zats (compare with the unsent rows above; a round sends from here)"
  fi
elif [ "$NET" = mainnet ]; then warn "keeper_pubkey missing from meta; cannot check balances"; fi

echo "== $FAILS FAIL, $WARNS WARN =="
if [ "$FAILS" = 0 ]; then echo "SAFE TO RUN: bash ops/round.sh $INSTANCE   (read the WARN lines first)"; exit 0
else echo "DO NOT RUN a round until every FAIL above is fixed (ops/PAYOUTS.md)"; exit 1; fi
