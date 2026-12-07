#!/usr/bin/env bash
# The launch lookup table of an instance (ops/DEPLOY.md section 18), run from the Mac over one ssh connection, so no long
# command has to be pasted: on 2026-11-14 a wrapped paste ran `svc-run.sh env ...` alone (environment dump) and later ran
# the real-run flag as its own shell command (dry run only).
#   ops/lut.sh snarksm dry             builds the sample launches on the server, prints the keys and the cost, signs nothing
#   ops/lut.sh snarksm create          the keeper creates the table (rent for the keys plus fees) and reads it back
#   ops/lut.sh snarksm set <table>     writes LAUNCH_LUT into the instance's engine env, restarts the API, shows its last lines
#   ops/lut.sh snarksm check           compiles one sample launch per config with and without the table, prints the byte sizes, signs nothing
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
INSTANCE="${1:-}"; ACTION="${2:-}"; TABLE="${3:-}"
HOST="${SNARKS_HOST:?set SNARKS_HOST (deploy@<server>) or create ops/host.conf}"
case "$INSTANCE" in snarks|snarksm) ;; *) echo "usage: ops/lut.sh snarks|snarksm dry|create|check|set <table>" >&2; exit 2 ;; esac
RUN="sudo /opt/$INSTANCE/repo/ops/svc-run.sh bun run lut:create --"
case "$ACTION" in
  dry) ssh -o ConnectTimeout=20 "$HOST" "$RUN" ;;
  check) ssh -o ConnectTimeout=20 "$HOST" "sudo /opt/$INSTANCE/repo/ops/svc-run.sh bun run lut:check" ;;
  create) ssh -o ConnectTimeout=20 "$HOST" "$RUN --i-understand-this-creates-a-lookup-table" ;;
  set)
    [[ "$TABLE" =~ ^[1-9A-HJ-NP-Za-km-z]{32,44}$ ]] || { echo "set needs the table address (base58)" >&2; exit 2; }
    ssh -o ConnectTimeout=20 "$HOST" "sudo bash -c '. /opt/$INSTANCE/repo/ops/instance.sh && instance_load $INSTANCE && instance_set_env /etc/$INSTANCE/engine.env LAUNCH_LUT $TABLE && systemctl restart $INSTANCE-api && sleep 3 && systemctl is-active $INSTANCE-api && journalctl -u $INSTANCE-api -n 5 --no-pager -o cat'" ;;
  *) echo "usage: ops/lut.sh snarks|snarksm dry|create|check|set <table>" >&2; exit 2 ;;
esac
