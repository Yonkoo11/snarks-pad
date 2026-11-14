#!/usr/bin/env bash
# Replaces one coin's description on the server, in both places it lives: the coins row in the instance database (what the
# site and the API show) and the metadata file <PUBLIC_DIR>/m/<mint>.json (what wallets and explorers read from the coin's
# on-chain uri). Written 2026-10-14 after Larpcheck flagged the $SNARKS description promising 60% of fees to holders while
# the pad pays 10%. Only the description changes; name, symbol, image and links stay as they are.
#   bash ops/fix-coin-description.sh snarksm <mint> ops/snarks-description.txt
# The text file holds the new description. The script prints the old text, the new text, and the file's description after
# the rewrite. The API reads the row on each request, so no restart. Explorers that cached the old file refresh on their
# own schedule.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-}"; MINT="${2:-}"; FILE="${3:-}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks) DB=/var/lib/snarks/data/devnet.sqlite ;; snarksm) DB=/var/lib/snarksm/data/mainnet.sqlite ;;
  *) echo "usage: ops/fix-coin-description.sh snarks|snarksm <mint> <text file>" >&2; exit 2 ;; esac
[[ "$MINT" =~ ^[1-9A-HJ-NP-Za-km-z]{32,44}$ ]] || { echo "mint must be a Solana address" >&2; exit 2; }
[ -s "$FILE" ] || { echo "text file missing or empty: $FILE" >&2; exit 2; }
DESC_JSON="$(python3 -c 'import json,sys; print(json.dumps(sys.stdin.read().strip()))' < "$FILE")"
# The whole job runs as one python program sent over stdin, so no shell variable crosses the ssh boundary.
PROG="$(cat <<PY
import json, os, re, sqlite3, stat, sys
def shown(t): return re.sub(r"[^\x20-\x7e]", "?", t)   # a description is untrusted text: never let it drive the terminal
mint = "$MINT"; db = "$DB"; path = "/var/lib/$INSTANCE/public/m/" + mint + ".json"; desc = $DESC_JSON
con = sqlite3.connect(db); cur = con.cursor()
row = cur.execute("select description from coins where mint = ?", (mint,)).fetchone()
if row is None: sys.exit("no coin with that mint in " + db)
print("old:", shown(row[0])); print("new:", shown(desc))
cur.execute("update coins set description = ? where mint = ?", (desc, mint)); con.commit(); con.close()
st = os.lstat(path)
if not stat.S_ISREG(st.st_mode): sys.exit("metadata path is not a regular file: " + path)   # this runs as root: never follow a link
with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW)) as f: meta = json.load(f)
meta["description"] = desc
tmp = path + ".tmp"
if os.path.lexists(tmp): os.remove(tmp)
with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f: f.write(json.dumps(meta))
os.chown(tmp, st.st_uid, st.st_gid); os.chmod(tmp, st.st_mode & 0o777); os.replace(tmp, path)
with open(path) as f: print("file now:", shown(json.load(f)["description"]))
PY
)"
printf '%s\n' "$PROG" | ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" 'sudo -n python3 -'
