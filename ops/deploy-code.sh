#!/usr/bin/env bash
# Puts this checkout's HEAD engine/ and ops/ (code only, no site build) on a running instance, with rollback copies first.
# Use when update-instance.sh refuses because OTHER work in this folder is unsaved: the files sent are HEAD's, never the working copy,
# so unsaved edits never reach the server. The server must run the commit you name, so nothing unexpected is overwritten.
#   ops/deploy-code.sh snarksm 7d8b261          deploy HEAD over a server that runs 7d8b261
#   ops/deploy-code.sh snarksm 7d8b261 --dry    check everything, change nothing
HOST_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/host.conf"; [ -z "${SNARKS_HOST:-}" ] && [ -f "$HOST_CONF" ] && . "$HOST_CONF"
set -euo pipefail
cd "$(dirname "$0")/.."
INSTANCE="${1:-}"; EXPECT="${2:-}"; DRY=0; [ "${3:-}" = "--dry" ] && DRY=1
HOST="${SNARKS_HOST:?set SNARKS_HOST or create ops/host.conf}"
case "$INSTANCE" in snarks) DB=devnet.sqlite; PORT=8787 ;; snarksm) DB=mainnet.sqlite; PORT=8789 ;; *) echo "usage: ops/deploy-code.sh snarks|snarksm <running-commit> [--dry]" >&2; exit 2 ;; esac
[ -n "$EXPECT" ] || { echo "name the commit the server runs (cat /opt/$INSTANCE/repo/.commit)" >&2; exit 2; }
C=$(git rev-parse --short HEAD); B="$C-$(date -u +%Y%m%dT%H%M%SZ)"
DIRTY="$(git status --porcelain -- engine ops || true)"
[ -z "$DIRTY" ] || echo "note: unsaved edits exist locally and are NOT sent (HEAD $C is):"$'\n'"$DIRTY"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=20 -o ControlMaster=auto -o ControlPath="$HOME/.ssh/cm-snarks-%C" -o ControlPersist=15m)
ssh() { command ssh "${SSH_OPTS[@]}" "$HOST" "$@"; }
for try in 1 2 3 4 5 6; do
  command ssh "${SSH_OPTS[@]}" -O check "$HOST" 2>/dev/null && break
  command ssh "${SSH_OPTS[@]}" -fN "$HOST" 2>/dev/null && break
  echo "connection attempt $try failed; retrying" >&2; sleep 5
done
command ssh "${SSH_OPTS[@]}" -O check "$HOST" 2>/dev/null || { echo "no connection after 6 tries; nothing changed" >&2; exit 1; }

RUNNING=$(ssh "cat /opt/$INSTANCE/repo/.commit 2>/dev/null || true")
[ "$RUNNING" = "$EXPECT" ] || { echo "server runs '$RUNNING', not '$EXPECT'; stopping" >&2; exit 1; }
deps_of() { git show "$1:engine/package.json" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(json.dumps({k: d.get(k) for k in ("dependencies","devDependencies","peerDependencies","optionalDependencies","trustedDependencies","overrides","resolutions","patchedDependencies")}, sort_keys=True))'; }
if ! git diff --quiet "$RUNNING" HEAD -- engine/bun.lock || [ "$(deps_of "$RUNNING")" != "$(deps_of HEAD)" ]; then
  echo "engine dependencies changed since $RUNNING: run bun install --frozen-lockfile on the server first" >&2; exit 1
fi
# every file the server holds must still be the running commit's version (no hand edits get silently overwritten)
CHANGED=$(git diff --name-only "$RUNNING" HEAD -- engine ops | grep -v '^engine/test/' || true)
for f in $CHANGED; do
  git cat-file -e "$RUNNING:$f" 2>/dev/null || continue
  want=$(git show "$RUNNING:$f" | shasum -a 256 | cut -c1-64)
  have=$(ssh "sudo sha256sum /opt/$INSTANCE/repo/$f 2>/dev/null | cut -c1-64 || true")
  [ "$want" = "$have" ] || { echo "server copy of $f is not $RUNNING's version; stopping" >&2; exit 1; }
done
KEEPER_WAS=$(ssh "systemctl is-active $INSTANCE-keeper || true")
# A keeper started by hand through svc-run.sh without --name lives in a transient run-u<N>.service, keeps the code and env it was
# started with, and is not restarted by this script (2026-11-06: a copy started on Oct 16 wrote a payout round with old rules). Refuse.
STRAY=$(ssh "for u in \$(systemctl list-units --type=service --state=running --plain --no-legend 'run-u*' | awk '{print \$1}'); do systemctl show -p ExecStart --value \"\$u\" | grep -q scripts/keeper.ts && [ \"\$(systemctl show -p User --value \"\$u\")\" = $INSTANCE ] && echo \"\$u\"; done; true")
[ -z "$STRAY" ] || { echo "a hand-started keeper copy is running beside $INSTANCE-keeper and would keep old code after this deploy: $STRAY"$'\n'"stop it on the server first: sudo systemctl stop $STRAY" >&2; exit 1; }
echo "instance $INSTANCE: $RUNNING -> $C, $(echo "$CHANGED" | grep -c .) code files, keeper $KEEPER_WAS"
[ "$DRY" = 1 ] && { echo "dry run: would copy repo+db to /home/deploy (*-before-$B), extract HEAD engine/ops, restart $INSTANCE-api$([ "$KEEPER_WAS" = active ] && echo " and $INSTANCE-keeper")"; exit 0; }

echo "1/3 rollback copies"
ssh "set -e; umask 077; cd /home/deploy
  tar -czf $INSTANCE-repo-before-$B.tgz -C /opt/$INSTANCE/repo --exclude=node_modules --exclude=engine/data --exclude=engine/keys engine ops
  sudo sh -c 'umask 077; sqlite3 /var/lib/$INSTANCE/data/$DB \".backup /home/deploy/$INSTANCE-db-before-$B.sqlite\"'
  sudo chown deploy:deploy $INSTANCE-db-before-$B.sqlite && chmod 600 $INSTANCE-db-before-$B.sqlite
  echo \"database copy: \$(sqlite3 $INSTANCE-db-before-$B.sqlite 'PRAGMA integrity_check')\""
echo "2/3 code"
git archive "$C" engine ops | ssh "tar -x -C /opt/$INSTANCE/repo && echo $C > /opt/$INSTANCE/repo/.commit"
for f in $CHANGED; do
  want=$(git show "$C:$f" | shasum -a 256 | cut -c1-64)
  have=$(ssh "sudo sha256sum /opt/$INSTANCE/repo/$f | cut -c1-64")
  [ "$want" = "$have" ] || { echo "after copy, $f on the server differs from HEAD; roll back from /home/deploy/$INSTANCE-repo-before-$B.tgz" >&2; exit 1; }
done
echo "3/3 restart"
UNITS="$INSTANCE-api"; [ "$KEEPER_WAS" = active ] && UNITS="$UNITS $INSTANCE-keeper"
ssh "sudo systemctl restart $UNITS && sleep 6 && systemctl is-active $UNITS | tr '\n' ' ' && curl -s -o /dev/null -w 'local /api/coins %{http_code}\n' http://127.0.0.1:$PORT/api/coins"
echo "rollback: tar -xzf /home/deploy/$INSTANCE-repo-before-$B.tgz -C /opt/$INSTANCE/repo && echo $RUNNING > /opt/$INSTANCE/repo/.commit && sudo systemctl restart $UNITS"
