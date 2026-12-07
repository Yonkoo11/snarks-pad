#!/usr/bin/env bash
# Read-only reconciliation after a payout round (ops/PAYOUTS.md). One epoch, or the latest.
#   bash ops/payout-postflight.sh snarksm [epochId]
# Re-fetches every Solana signature of the epoch from a public RPC, sums the ledger by kind and
# state, and prints the difference against the harvested amount. Never reads env files or keys.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTANCE="${1:-snarksm}"; EPOCH="${2:-}"
case "$INSTANCE" in
  snarksm) DBFILE=mainnet.sqlite; RPC=https://api.mainnet-beta.solana.com ;;
  snarks)  DBFILE=devnet.sqlite;  RPC=https://api.devnet.solana.com ;;
  *) echo "unknown instance $INSTANCE" >&2; exit 2 ;;
esac
[ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
: "${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
FAILS=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; FAILS=$((FAILS+1)); }

S="$(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$SNARKS_HOST" "
  Q() { sudo -n sqlite3 -readonly -separator '|' /var/lib/$INSTANCE/data/$DBFILE \"\$1\" 2>&1; }
  E='$EPOCH'; [ -n \"\$E\" ] || E=\$(Q \"select id from epochs order by at desc limit 1\")
  echo \"epoch=\$E\"
  echo \"head=\$(Q \"select at||'|'||status||'|'||harvestedZats||'|'||coalesce(teamGrossZats,0)||'|'||coalesce(teamSolanaZats,0) from epochs where id='\$E'\")\"
  Q \"select 'row|'||kind||'|'||st||'|'||count(*)||'|'||sum(amountZats) from (select (case when flag='team' and kind='shielded' then 'teamshielded' else kind end) kind, amountZats, (case when sig is null then 'unsent' when sig like 'zcash-intent:%' then 'pending_zcash' when sig like 'carried:%' then 'carried' when sig='zero_after_fee' then 'zero_after_fee' else 'sent' end) st from payouts where epochId='\$E') group by kind, st\"
  Q \"select 'sig|'||replace(sig,'fallback_solana:','') from payouts where epochId='\$E' and sig is not null and sig not like 'zcash-intent:%' and sig not like 'carried:%' and sig<>'zero_after_fee' group by 1\"
  echo \"other_unsent=\$(Q \"select count(*)||'/'||coalesce(sum(amountZats),0)||'/'||coalesce(group_concat(distinct epochId),'') from payouts where epochId<>'\$E' and (sig is null or sig like 'zcash-intent:%')\")\"
  echo \"zcash_txids=\$(Q \"select zcashTxids from epochs where id='\$E'\")\"
" 2>&1)"
get() { sed -n "s/^$1=//p" <<<"$S" | head -1; }
E="$(get epoch)"; IFS='|' read -r AT STATUS HARV TEAMG TEAMS <<<"$(get head)"
[ -n "$HARV" ] || { echo "epoch $E not found: $S"; exit 2; }
echo "== postflight $INSTANCE epoch $E ($AT) status $STATUS =="
echo "harvested $HARV zats; team gross $TEAMG, team Solana $TEAMS; zcash txids $(get zcash_txids)"
SENT=0; CARRIED=0; PENDING=0; UNSENT=0; TSPEND=0
while IFS='|' read -r _ kind state n z; do
  [ -n "$kind" ] || continue
  echo "  $kind $state: $n rows, $z zats"
  [ "$kind" = team ] && continue  # the team transfer is counted once, as TEAMG (its row would double it)
  # The team's own shielded slice (TEAM_ZCASH_ADDRESS) is inside TEAMG too, so it is not a holder row; but a slice still waiting is not a finished round.
  if [ "$kind" = teamshielded ]; then case "$state" in pending_zcash|unsent) TSPEND=$((TSPEND+z)) ;; esac; continue; fi
  case "$state" in sent) SENT=$((SENT+z)) ;; carried) CARRIED=$((CARRIED+z)) ;; pending_zcash) PENDING=$((PENDING+z)) ;; unsent) UNSENT=$((UNSENT+z)) ;; zero_after_fee) ;; esac
done <<<"$(sed -n 's/^row|//p' <<<"$S" | sed 's/^/row|/')"
HOLDERS=$((SENT+CARRIED+PENDING+UNSENT)); TOTAL=$((HOLDERS+TEAMG)); DIFF=$((HARV-TOTAL))
echo "holders $HOLDERS (sent $SENT + carried $CARRIED + pending shielded $PENDING + unsent $UNSENT) + team $TEAMG = $TOTAL; harvested - that = $DIFF zats"
ABS=${DIFF#-}
if [ "$HARV" -gt 0 ] && [ $((ABS*100)) -gt "$HARV" ]; then fail "ledger total is off from harvested by more than 1% ($DIFF zats); explain it before reporting"
else pass "ledger total within 1% of harvested ($DIFF zats; carried-forward from earlier rounds and dust explain small gaps)"; fi
[ "$PENDING" = 0 ] && pass "no holder shielded rows waiting on a Zcash transaction" || fail "$PENDING zats of holder shielded payouts still pending (zcash-intent rows); the round is not finished"
[ "$TSPEND" = 0 ] && pass "team shielded slice not waiting" || fail "team shielded slice of $TSPEND zats is still pending or unsent; the round is not finished"
[ "$UNSENT" = 0 ] && pass "no rows without a signature" || fail "$UNSENT zats in rows with no signature"
[ "$TEAMG" = 0 ] || [ "$STATUS" = ok ] && pass "team share state: epoch $STATUS" || fail "team share $TEAMG zats recorded but epoch is $STATUS (team transfer may be pending)"
OU="$(get other_unsent)"; case "$OU" in 0/*) pass "no unsent rows in other epochs" ;; *) fail "unsent rows in OTHER epochs (count/zats/epochs): $OU (2026-11-06 lesson)" ;; esac

# Re-fetch every Solana signature of this epoch from a public RPC.
SIGS=(); while IFS= read -r s; do [[ "$s" =~ ^[1-9A-HJ-NP-Za-km-z]{86,88}$ ]] && SIGS+=("$s"); done <<<"$(sed -n 's/^sig|//p' <<<"$S")"
if [ "${#SIGS[@]}" = 0 ]; then echo "no Solana signatures in this epoch"
else
  OK=0; BAD=0; i=0
  while [ $i -lt ${#SIGS[@]} ]; do
    CHUNK="$(printf '%s\n' "${SIGS[@]:$i:50}" | jq -R . | jq -s .)"
    N=$(jq length <<<"$CHUNK"); RES=""
    for try in 1 2 3 4; do
      RES="$(curl -s --max-time 20 "$RPC" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getSignatureStatuses\",\"params\":[$CHUNK,{\"searchTransactionHistory\":true}]}")"
      [ "$(jq -r '.result.value|type' <<<"$RES" 2>/dev/null)" = array ] && break; RES=""; sleep $((try*3))
    done
    if [ -z "$RES" ]; then echo "  RPC gave no answer for $N signatures (rate limit?); counted as unverified"; BAD=$((BAD+N)); i=$((i+50)); continue; fi
    OK=$((OK + $(jq '[.result.value[]? | select(. != null and .err == null and (.confirmationStatus=="finalized" or .confirmationStatus=="confirmed"))] | length' <<<"$RES")))
    BAD=$((BAD + $(jq '[.result.value[]? | select(. == null or .err != null)] | length' <<<"$RES")))
    i=$((i+50))
  done
  [ "$BAD" = 0 ] && [ "$OK" = "${#SIGS[@]}" ] && pass "all ${#SIGS[@]} Solana signatures re-fetched and finalized" || fail "signatures: $OK finalized, $BAD missing or failed, of ${#SIGS[@]}"
fi
echo "== $FAILS FAIL =="
[ "$FAILS" = 0 ] && echo "ROUND RECONCILED for $E" || echo "ROUND NOT DONE: report the FAIL lines, do not call it paid"
exit $(( FAILS > 0 ))
