#!/usr/bin/env bash
# Owner-run (2026-11-08): upgrades the treasury wallet databases to the schema the NU7 signing tool expects, devnet first.
# Why: the first mainnet round with the new tool stopped at sync with "no such table: transparent_spend_locator_map".
# Backups made by ops/devtool-upgrade.sh sit in /var/backups/<instance>/zcash-wallet-before-nu7-*.tgz (restore = untar over /var/lib/<instance>).
# Reads the wallet folder and key-file PATH from the service environment on the server; prints neither.
#   bash ops/wallet-upgrade.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
[ -z "${SNARKS_HOST:-}" ] && [ -f "$HERE/host.conf" ] && . "$HERE/host.conf"
HOST="${SNARKS_HOST:?set SNARKS_HOST}"
BIN=/opt/snarks/bin/zcash-devtool
for i in snarks snarksm; do
  echo "== $i: upgrade, then sync =="
  ssh -o BatchMode=yes "$HOST" "sudo /opt/$i/repo/ops/svc-run.sh bash -c '$BIN wallet -w \"\$TREASURY_WALLET_DIR\" upgrade -i \"\$TREASURY_IDENTITY_FILE\" 2>&1 | tail -3 && $BIN wallet -w \"\$TREASURY_WALLET_DIR\" sync 2>&1 | tail -3'" | cut -c1-200
  echo "$i: ok"
done
echo "Both wallets upgraded and synced. Tell Claude; the round resumes next."
