#!/usr/bin/env bash
# Puts the mainnet keeper's Solana private key (base58, the form Phantom/Solflare "Import private key" take) on this Mac's
# clipboard for the owner's own backup, without showing it anywhere, and wipes the clipboard again after 5 minutes.
# Prints only the public key, so the owner can check it is HEB9... before pasting. Run it in Terminal right before pasting.
#   ops/copy-keeper-key.sh [instance]     (default snarksm)
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-snarksm}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/copy-keeper-key.sh snarks|snarksm" >&2; exit 2 ;; esac
REMOTE="p=\$(sudo sed -n 's/^KEEPER_KEYPAIR_PATH=//p' /etc/$INSTANCE/engine.env | head -1); sudo cat \"\${p:-/etc/$INSTANCE/keys/keeper-mainnet.json}\""
ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$REMOTE" | python3 -I -c '
import json, subprocess, sys
A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
def b58(b):
    n = int.from_bytes(b, "big"); s = ""
    while n: n, r = divmod(n, 58); s = A[r] + s
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + s
k = bytes(json.load(sys.stdin))
if len(k) != 64: sys.exit("not a 64-byte Solana keypair")
subprocess.run(["pbcopy"], input=b58(k).encode(), check=True)
print("Copied. Public key: " + b58(k[32:]))
'
( sleep "${CLEAR_AFTER_SECONDS:-300}"; pbcopy < /dev/null ) > /dev/null 2>&1 &
echo "Paste it into the Passwords app now (Command+V). The clipboard is wiped in 5 minutes."
