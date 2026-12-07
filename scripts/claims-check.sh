#!/usr/bin/env bash
# Fails a public draft that states a capability docs/capabilities.md does not mark `proven`.
# Usage: scripts/claims-check.sh <draft.md> [...]   Lines that tell the reader what NOT to say are skipped.
set -u
root="$(cd "$(dirname "$0")/.." && pwd)"
exec python3 -I - "$root/docs/capabilities.md" "$@" <<'PY'
import re, sys
reg, files = sys.argv[1], sys.argv[2:]
rows = []
for line in open(reg, encoding="utf-8"):
    if not line.startswith("|") or line.startswith("|---") or line.startswith("| id"): continue
    cells = [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", line.strip())[1:-1]]
    if len(cells) != 5: continue
    cid, cap, state, proof, blocks = cells
    if state == "proven" or blocks == "NONE": continue
    rows.append((cid, state, re.compile(blocks, re.I)))
skip = re.compile(r"must not|do not|don.t claim|never|not claim|^\s*-?\s*no \"|HOLD|Don't claim", re.I)
bad = 0
for f in files:
    lines = open(f, encoding="utf-8").read().split("\n")
    marked = any("<!-- post -->" in l for l in lines)  # a file with markers is checked only inside them
    inside = not marked
    for n, text in enumerate(lines, 1):
        if "<!-- post -->" in text: inside = True; continue
        if "<!-- /post -->" in text: inside = not marked; continue
        if not inside or skip.search(text): continue
        for cid, state, rx in rows:
            m = rx.search(text)
            if m:
                bad += 1
                print(f"{f}:{n}: '{m.group(0)}' claims {cid}, which is only '{state}'")
print("claims-check:", "FAIL" if bad else "ok", f"({bad} problem(s), {len(files)} file(s))")
sys.exit(1 if bad else 0)
PY
