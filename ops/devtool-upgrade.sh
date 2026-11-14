#!/usr/bin/env bash
# Rebuilds the Zcash signing tool (zcash-devtool) for NU7 on the server and installs it, run from this machine.
# One command for the 2026-11-07 lesson in ops/PAYOUTS.md: the tool predates the network upgrade, every shielded send fails.
#   bash ops/devtool-upgrade.sh --check     read-only: toolchain, disk, what would change (safe any time)
#   bash ops/devtool-upgrade.sh             build (5-15 min on the server), verify, back up, install, pin, restart, preflight
#   bash ops/devtool-upgrade.sh --rebuild   same, but throw away a build already sitting on the server
# What it changes on the server, in order, each step printed:
#   1. copies engine/scripts/build-devtool.sh from THIS checkout to ~deploy/devtool-build (the server's repo copy is older)
#   2. builds in the background as deploy (survives a dropped ssh), polls the log; a finished build is reused on rerun
#   3. refuses unless the build left its NU7 height file (3543405) next to the binary, and the binary runs --help
#   4. backs up the old binary + .sha256 and both treasury wallet folders (/var/lib/<i>/zcash) to /var/backups/<i>/
#   5. installs binary, .sha256, .nu7-height, Cargo.lock, Cargo.toml into /opt/snarks/bin (atomic rename)
#   6. rewrites the ZCASH_DEVTOOL_SHA256= line in /etc/snarks/engine.env and /etc/snarksm/engine.env (prints a line count, never a value)
#   7. restarts the units that read that line at start: snarks-api, snarksm-api, snarks-keeper. snarksm-keeper is not started.
#   8. opens each treasury wallet with the new tool (wallet balance, read-only) and runs the payout preflight
# Running it is the owner's go for steps 4-7 (ops/PAYOUTS.md section 7). Nothing here reads or prints a key or an env value.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
[ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
MODE="${1:-run}"
case "$MODE" in --check|run|--rebuild) ;; *) echo "usage: ops/devtool-upgrade.sh [--check|--rebuild]" >&2; exit 2 ;; esac
NU7_HEIGHT=3543405   # Zcash mainnet NU7 activation; the build script patches it into the library and records it
BIN=/opt/snarks/bin/zcash-devtool
BUILD='$HOME/devtool-build'
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
S() { ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$@"; }
vge() { awk -v a="$1" -v b="$2" 'BEGIN{na=split(a,x,"."); nb=split(b,y,"."); for(i=1;i<=3;i++){if((x[i]+0)>(y[i]+0))exit 0; if((x[i]+0)<(y[i]+0))exit 1} exit 0}'; }
step() { echo; echo "== $* =="; }

step "0. what the server has now"
S "set -e
  echo \"installed: \$(stat -c '%y' $BIN | cut -d. -f1), zcash_protocol \$(strings $BIN | grep -o 'zcash_protocol-[0-9][0-9.]*' | sort -V | tail -1 | sed 's/zcash_protocol-//'), sha \$(sha256sum $BIN | cut -c1-12)…\"
  echo \"pin file: \$(cut -c1-12 $BIN.sha256)…\"
  bash -lc 'echo \"toolchain: \$(cargo --version | cut -d\" \" -f1-2), protoc \$(protoc --version | cut -d\" \" -f2)\"'
  echo \"disk free: \$(df -h /home | awk 'NR==2{print \$4}'), ram: \$(free -m | awk 'NR==2{print \$7}') MB available, cpus \$(nproc)\"
  echo \"units: api \$(systemctl is-active snarks-api) / \$(systemctl is-active snarksm-api), keeper \$(systemctl is-active snarks-keeper) / \$(systemctl is-active snarksm-keeper)\"
  [ -f $BUILD/out/zcash-devtool.sha256 ] && echo \"a finished build is on the server from \$(stat -c '%y' $BUILD/out/zcash-devtool | cut -d. -f1)\" || echo 'no build on the server yet'
"
LOCAL_SUM="$(shasum -a 256 "$HERE/../engine/scripts/build-devtool.sh" | cut -c1-16)"
echo "build script (this checkout): $LOCAL_SUM; server repo copy: $(S 'sha256sum /opt/snarksm/repo/engine/scripts/build-devtool.sh' | cut -c1-16) (differs = expected, this script ships the local one)"
if [ "$MODE" = --check ]; then echo; echo "CHECK ONLY. Steps 1-8 above would run with: bash ops/devtool-upgrade.sh"; exit 0; fi

step "1. copy the build script to the server"
S "mkdir -p $BUILD && chmod 700 $BUILD"
scp -q "$HERE/../engine/scripts/build-devtool.sh" "$HOST:devtool-build/build-devtool.sh"
REMOTE_SUM="$(S "sha256sum $BUILD/build-devtool.sh" | cut -c1-16)"
[ "$LOCAL_SUM" = "$REMOTE_SUM" ] || { echo "copied script does not match ($LOCAL_SUM vs $REMOTE_SUM); stopping" >&2; exit 1; }
echo "copied, checksum matches"

step "2. build (background on the server, log polled every 60 s)"
[ "$MODE" = --rebuild ] && S "rm -rf $BUILD/out $BUILD/build.log $BUILD/done $BUILD/exit"
if S "[ -f $BUILD/out/zcash-devtool.sha256 ] && [ -f $BUILD/done ]"; then
  echo "reusing the finished build already on the server (--rebuild to redo it)"
else
  S "cd $BUILD && rm -f done exit && nohup bash -lc 'bash ./build-devtool.sh ./out; echo \$? > exit; [ \$(cat exit) = 0 ] && touch done' > build.log 2>&1 < /dev/null &"
  START=$(date +%s)
  while ! S "[ -f $BUILD/done ]"; do
    if S "[ -f $BUILD/exit ] && [ \"\$(cat $BUILD/exit)\" != 0 ]"; then
      echo "build stopped without finishing; last log lines:" >&2; S "tail -20 $BUILD/build.log" >&2; exit 1
    fi
    echo "  $(( ($(date +%s) - START) / 60 )) min: $(S "tail -1 $BUILD/build.log | cut -c1-110")"
    sleep 60
  done
  echo "build finished after $(( ($(date +%s) - START) / 60 )) min"
  S "tail -4 $BUILD/build.log"
fi

step "3. verify the new binary before touching anything"
NEWSUM="$(S "cut -d' ' -f1 $BUILD/out/zcash-devtool.sha256")"
ACTUAL="$(S "sha256sum $BUILD/out/zcash-devtool | cut -d' ' -f1")"
PROTO="$(S "strings $BUILD/out/zcash-devtool | grep -o 'zcash_protocol-[0-9][0-9.]*' | sort -V | tail -1 | sed 's/zcash_protocol-//'")"
HEIGHT="$(S "cat $BUILD/out/zcash-devtool.nu7-height 2>/dev/null" || true)"
[[ "$NEWSUM" =~ ^[0-9a-f]{64}$ ]] && [ "$NEWSUM" = "$ACTUAL" ] || { echo "sha256 file ($NEWSUM) does not match the binary ($ACTUAL); stopping" >&2; exit 1; }
[ "$HEIGHT" = "$NU7_HEIGHT" ] || { echo "build has no NU7 height file with $NU7_HEIGHT (got '${HEIGHT:-none}'); stopping" >&2; exit 1; }
S "$BUILD/out/zcash-devtool --help >/dev/null" || { echo "new binary does not run; stopping" >&2; exit 1; }
OLDSUM="$(S "sha256sum $BIN | cut -d' ' -f1")"
[ "$NEWSUM" != "$OLDSUM" ] || { echo "the new build is byte-identical to the installed tool; nothing to do"; exit 0; }
echo "new tool: zcash_protocol $PROTO, NU7 height $HEIGHT, sha ${NEWSUM:0:12}…, runs"

step "4. back up the old tool and both treasury wallet folders"
S "set -e
  for i in snarks snarksm; do
    sudo install -d -m 700 /var/backups/\$i
    sudo tar -C /var/lib/\$i -czf /var/backups/\$i/zcash-wallet-before-nu7-$STAMP.tgz zcash
    echo \"  /var/backups/\$i/zcash-wallet-before-nu7-$STAMP.tgz \$(sudo stat -c %s /var/backups/\$i/zcash-wallet-before-nu7-$STAMP.tgz) bytes\"
  done
  sudo cp -p $BIN /var/backups/snarksm/zcash-devtool.before-nu7-$STAMP
  sudo cp -p $BIN.sha256 /var/backups/snarksm/zcash-devtool.sha256.before-nu7-$STAMP
  echo '  old binary + pin file kept in /var/backups/snarksm/'
"

step "5. install into /opt/snarks/bin"
S "set -e
  cd $BUILD/out
  install -m 755 zcash-devtool $BIN.new && mv -f $BIN.new $BIN
  install -m 644 zcash-devtool.sha256 $BIN.sha256
  install -m 644 zcash-devtool.nu7-height $BIN.nu7-height
  install -m 644 zcash-devtool.Cargo.lock $BIN.Cargo.lock
  install -m 644 zcash-devtool.Cargo.toml $BIN.Cargo.toml
  echo \"  installed, sha \$(sha256sum $BIN | cut -c1-12)…, pin file \$(cut -c1-12 $BIN.sha256)…\"
"

step "6. pin the new checksum in both engine env files (counts only)"
S "set -e
  for i in snarks snarksm; do
    F=/etc/\$i/engine.env
    if sudo grep -q '^ZCASH_DEVTOOL_SHA256=' \$F; then sudo sed -i 's/^ZCASH_DEVTOOL_SHA256=.*/ZCASH_DEVTOOL_SHA256=$NEWSUM/' \$F
    else echo 'ZCASH_DEVTOOL_SHA256=$NEWSUM' | sudo tee -a \$F >/dev/null; fi
    echo \"  \$F: \$(sudo grep -c '^ZCASH_DEVTOOL_SHA256=$NEWSUM\$' \$F) line(s) carry the new pin\"
  done
"

step "7. restart the units that read the pin at start (snarksm-keeper left as it is)"
S "set -e
  sudo systemctl restart snarks-api snarksm-api snarks-keeper
  sleep 3
  echo \"  api \$(systemctl is-active snarks-api) / \$(systemctl is-active snarksm-api), keeper \$(systemctl is-active snarks-keeper) / \$(systemctl is-active snarksm-keeper)\"
  echo \"  mainnet api answers: \$(curl -s --max-time 10 http://127.0.0.1:8789/api/treasury | jq -c '{paused,epochsNeedingAttention}')\"
"

step "8. each treasury wallet opens with the new tool"
for i in snarks snarksm; do
  echo "  $i:"
  S "sudo /opt/$i/repo/ops/svc-run.sh bash -c '$BIN wallet -w \"\$TREASURY_WALLET_DIR\" balance' 2>&1" | sed 's/^/    /' | head -12
done

echo
bash "$HERE/payout-preflight.sh" snarksm || true
echo
echo "Next: if the preflight says SAFE TO RUN, the round resumes with: bash ops/round.sh snarksm   then: bash ops/payout-postflight.sh snarksm"
