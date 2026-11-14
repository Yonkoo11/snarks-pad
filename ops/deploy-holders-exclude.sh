#!/usr/bin/env bash
# Copies engine/src/holders.ts (PAD_EXCLUDE_OWNERS, commit c86fde2) onto the mainnet server and checks it.
# Refuses if the server's copy differs from the version just before that commit. The original is kept in /var/backups/snarksm.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; . "$HOST_CONF"
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
R=/opt/snarksm/repo; f=engine/src/holders.ts
want="$(git show c86fde2^:$f | shasum | cut -c1-12)"
have="$(ssh -o BatchMode=yes "$SNARKS_HOST" "sudo shasum $R/$f" | cut -c1-12)"
[ "$want" = "$have" ] || { echo "server copy of $f differs from the expected version; stopping" >&2; exit 1; }
D="$(ssh -o BatchMode=yes "$SNARKS_HOST" 'mktemp -d')"
scp -q $f "$SNARKS_HOST:$D/"
[ "$(shasum -a 256 $f | cut -c1-64)" = "$(ssh -o BatchMode=yes "$SNARKS_HOST" "sha256sum $D/holders.ts" | cut -c1-64)" ] || { echo "staged copy does not match; stopping" >&2; exit 1; }
ssh -o BatchMode=yes "$SNARKS_HOST" "sudo install -d -m 700 /var/backups/snarksm; sudo cp -p $R/$f /var/backups/snarksm/holders.ts.orig; sudo cp $D/holders.ts $R/$f; rm -rf $D; sudo grep -c PAD_EXCLUDE_OWNERS $R/$f"
echo "deployed; keeper not touched"
