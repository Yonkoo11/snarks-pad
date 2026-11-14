#!/usr/bin/env bash
# Installs the API's systemd unit from ops/templates/api.service on the server and restarts the API. Usage: ops/install-api-unit.sh snarksm
# Why it exists: on 2026-10-28 the live snarksm-api.service predated the template's `secrets-api.env` line, so the API kept running on the
# shared key after `ops/push-secrets.sh snarksm api`. This renders the template, shows the diff against the installed unit, keeps a copy of
# the old one in /home/deploy, installs, daemon-reloads and restarts. Nothing in secrets or engine.env is touched.
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
I="${1:-}"; case "$I" in snarks|snarksm) ;; *) echo "usage: ops/install-api-unit.sh snarks|snarksm" >&2; exit 2 ;; esac
TEMPLATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/templates/api.service"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
sed "s/__INSTANCE__/$I/g" "$TEMPLATE" | ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "
  set -e
  cat > /home/deploy/$I-api.service.new
  U=/etc/systemd/system/$I-api.service
  if sudo diff -q \$U /home/deploy/$I-api.service.new >/dev/null; then echo 'unit already matches the template'; rm /home/deploy/$I-api.service.new; exit 0; fi
  echo 'changes (installed -> template):'; sudo diff \$U /home/deploy/$I-api.service.new || true
  sudo cp \$U /home/deploy/$I-api.service.before-$STAMP
  sudo install -m 644 -o root -g root /home/deploy/$I-api.service.new \$U
  rm /home/deploy/$I-api.service.new
  sudo systemctl daemon-reload
  sudo systemctl restart $I-api
  sleep 3
  echo \"$I-api: \$(systemctl is-active $I-api); old unit kept at /home/deploy/$I-api.service.before-$STAMP\"
"
