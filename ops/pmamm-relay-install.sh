#!/usr/bin/env bash
# Installs the pm-AMM practice-market helper on the DEVNET instance's server (test.snarks.fun). Runs on the Mac, after ops/update-instance.sh snarks
# has put engine/ and ops/ on the server. Secrets travel over ssh stdin and are never printed; only names and "set" are shown.
#   ops/pmamm-relay-install.sh --dry     checks the Mac-side files and the server, changes nothing
#   ops/pmamm-relay-install.sh           copies the devnet sponsor wallet and the RPC key, installs and starts the unit, renders Caddy
# Sources on the Mac: PMAMM_SPONSOR_KEYPAIR (a DEVNET keypair json, required) and the engine's private RPC file (PAD_ENV_FILE, default
# ~/.config/snarks-pad/rpc.env) for the key.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
cd "$(dirname "$0")/.."
. ops/envfile.sh
DRY=0; [ "${1:-}" = "--dry" ] && DRY=1
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
KP="${PMAMM_SPONSOR_KEYPAIR:?set PMAMM_SPONSOR_KEYPAIR to a devnet keypair json}"
RPC_FILE="${PAD_ENV_FILE:-$HOME/.config/snarks-pad/rpc.env}"
[ -f "$KP" ] || { echo "no keypair file at the PMAMM_SPONSOR_KEYPAIR path" >&2; exit 1; }
python3 -c 'import json,sys; a=json.load(open(sys.argv[1])); assert isinstance(a,list) and len(a)==64' "$KP" || { echo "that file is not a 64-byte keypair json" >&2; exit 1; }
key="$(value_of "$RPC_FILE" HELIUS_API_KEY)"
printf '%s\n' "$key" | grep -qE '^[A-Za-z0-9_-]{16,64}$' || { echo "HELIUS_API_KEY in the RPC file is missing or not shaped like a key" >&2; exit 1; }
echo "Mac side: keypair json ok, HELIUS_API_KEY set"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST")
"${SSH[@]}" 'test -x /opt/snarks/bin/bun && test -f /opt/snarks/repo/engine/scripts/pmamm-gas-relay.ts && test -f /opt/snarks/repo/ops/templates/pmamm-relay.service' \
  || { echo "the server does not have the relay code yet: run ops/update-instance.sh snarks first" >&2; exit 1; }
echo "server side: bun, relay script and unit template present"
[ "$DRY" = 1 ] && { echo "dry run: nothing changed"; exit 0; }
# root:root 0600, replaced atomically; the service gets them through systemd (EnvironmentFile / LoadCredential), never as files it can read
printf 'HELIUS_API_KEY=%s\n' "$key" | "${SSH[@]}" 'sudo sh -c "umask 077; cat > /etc/snarks/pmamm-relay.env.new && chown root:root /etc/snarks/pmamm-relay.env.new && mv /etc/snarks/pmamm-relay.env.new /etc/snarks/pmamm-relay.env"'
unset key
"${SSH[@]}" 'sudo sh -c "umask 077; cat > /etc/snarks/pmamm-sponsor.json.new && chown root:root /etc/snarks/pmamm-sponsor.json.new && mv /etc/snarks/pmamm-sponsor.json.new /etc/snarks/pmamm-sponsor.json"' < "$KP"
"${SSH[@]}" 'sudo install -m 644 /opt/snarks/repo/ops/templates/pmamm-relay.service /etc/systemd/system/pmamm-relay.service && sudo systemctl daemon-reload && sudo systemctl enable --now pmamm-relay && sleep 4 && systemctl is-active pmamm-relay'
"${SSH[@]}" 'sudo /opt/snarks/repo/ops/caddy-render.sh --reload 2>&1 | tail -4'
echo "installed. Check: POST https://test.snarks.fun/pmamm/gas with an empty body returns bad_wallet; then a buy from a fresh browser."
