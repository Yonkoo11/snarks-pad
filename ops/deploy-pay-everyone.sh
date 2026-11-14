#!/usr/bin/env bash
# Copies the two engine files behind `round.sh --pay-everyone` (commit 398dab8) onto the mainnet server and checks them.
# Refuses if the server's copy of either file differs from the version just before that commit. Originals are kept in /var/backups/snarksm on the server.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; . "$HOST_CONF"
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
R=/opt/snarksm/repo
for f in engine/src/config.ts engine/src/epoch/solanaPayout.ts; do
  want="$(git show 398dab8^:$f | shasum | cut -c1-12)"
  have="$(ssh -o BatchMode=yes "$SNARKS_HOST" "sudo shasum $R/$f" | cut -c1-12)"
  [ "$want" = "$have" ] || { echo "server copy of $f differs from the expected version; stopping" >&2; exit 1; }
done
D="$(ssh -o BatchMode=yes "$SNARKS_HOST" 'mktemp -d')"   # private (0700) staging dir, not a guessable /tmp name
scp -q engine/src/config.ts engine/src/epoch/solanaPayout.ts "$SNARKS_HOST:$D/"
for f in engine/src/config.ts engine/src/epoch/solanaPayout.ts; do
  want="$(shasum -a 256 "$f" | cut -c1-64)"
  have="$(ssh -o BatchMode=yes "$SNARKS_HOST" "sha256sum $D/$(basename "$f")" | cut -c1-64)"
  [ "$want" = "$have" ] || { echo "staged copy of $f does not match the local file; stopping" >&2; exit 1; }
done
ssh -o BatchMode=yes "$SNARKS_HOST" "sudo install -d -m 700 /var/backups/snarksm; for f in engine/src/config.ts engine/src/epoch/solanaPayout.ts; do sudo cp -p $R/\$f /var/backups/snarksm/\$(basename \$f).orig; sudo cp $D/\$(basename \$f) $R/\$f; done; rm -rf $D; sudo grep -c payClosedAccounts $R/engine/src/config.ts $R/engine/src/epoch/solanaPayout.ts"
echo "deployed; keeper not touched"
