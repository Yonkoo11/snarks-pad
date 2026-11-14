#!/usr/bin/env bash
# Builds the pinned zcash-devtool (the binary that holds the treasury key) from source and prints the
# sha256 to pin on the machine that runs it (audit/S2-SUPPLY-CHAIN.md). Needs git, cargo and protoc.
#   bash scripts/build-devtool.sh [output-dir]      (default: probe/zcash-batch/work/bin)
# Then on the keeper: export ZCASH_DEVTOOL_BIN=<output-dir>/zcash-devtool ZCASH_DEVTOOL_SHA256=<the printed sha256>
# The pad refuses to run the binary if its checksum differs (src/zcash/devtool.ts). A rebuild on another machine
# or toolchain gives another checksum: pin the one of the binary you actually copied to the keeper.
#
# NU7 (2026-11-07): Zcash mainnet activated NU7 at height 3,543,405 (2026-11-03). The 5a26ee8 build (2026-08-28,
# zcash_protocol 0.10.5) signs with the NU6.3 branch id and every mainnet send is rejected with
# "transaction uses an incorrect consensus branch id". zcash-devtool main (0b3436b, 2026-10-17) builds against
# librustzcash eb38d7a (0.11 pre-release), whose mainnet NU7 height is still None. The upstream fix is librustzcash
# f53a9b4 ("Set the public mainnet activation height for NU7": one line, None -> Some(3_543_405)). Moving the whole
# library to the 2026-10-22 release (d0f7899) does not compile with 0b3436b (7 errors, 2026-11-07: signature_hash
# moved, sighash_v5 private, AdvanceConfig::new and a pay_manual call gained arguments), and zcash-devtool has no
# upstream commit that adapts yet. So this script keeps Cargo.toml and Cargo.lock exactly as upstream (--locked),
# downloads the locked sources, applies that single line to the downloaded eb38d7a checkout, and builds.
# The applied height is written to zcash-devtool.nu7-height next to the binary; ops/payout-preflight.sh reads it.
set -euo pipefail

COMMIT="0b3436b"   # zcash-devtool main 2026-10-17 (0b3436bb8d235c67cd36b800cb45a7b1b489c415)
LRZ="eb38d7a373661179dbc083a2fd58b3a6c9b25818"   # the librustzcash rev pinned at $COMMIT (no mainnet NU7 height)
NU7_HEIGHT=3543405   # Zcash mainnet NU7 activation, as set upstream by librustzcash f53a9b4
REPO="https://github.com/zcash/zcash-devtool"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$HERE/../probe/zcash-batch/work/bin}"
mkdir -p "$OUT" && OUT="$(cd "$OUT" && pwd)"   # absolute, because the script cd's into a temp dir that is deleted on exit
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

command -v cargo >/dev/null || { echo "cargo is required" >&2; exit 1; }
command -v protoc >/dev/null || { echo "protoc is required (brew install protobuf)" >&2; exit 1; }

git clone --quiet "$REPO" "$WORK/zcash-devtool"
cd "$WORK/zcash-devtool"
git checkout --quiet "$COMMIT"
HEAD_SHA="$(git rev-parse HEAD)"
case "$HEAD_SHA" in "$COMMIT"*) ;; *) echo "checked out $HEAD_SHA, expected $COMMIT" >&2; exit 1;; esac
[ -f Cargo.lock ] || { echo "no Cargo.lock at $COMMIT: refusing an unlocked build" >&2; exit 1; }

# Download exactly the locked sources, then set the mainnet NU7 height in the librustzcash checkout (one line).
grep -q "rev = \"$LRZ\"" Cargo.toml || { echo "Cargo.toml at $COMMIT no longer pins librustzcash $LRZ" >&2; exit 1; }
cargo fetch --locked
CONS="$(ls -d "${CARGO_HOME:-$HOME/.cargo}"/git/checkouts/librustzcash-*/"${LRZ:0:7}" | head -1)/components/zcash_protocol/src/consensus.rs"
[ -f "$CONS" ] || { echo "librustzcash ${LRZ:0:7} consensus.rs not found after fetch" >&2; exit 1; }
# Cargo keeps the checkout between runs, so an earlier run may have patched it already: accept either state, never a third.
case "$(grep -c 'NetworkUpgrade::Nu7 => None,' "$CONS")" in
  1) sed -i.bak "s/NetworkUpgrade::Nu7 => None,/NetworkUpgrade::Nu7 => Some(BlockHeight($NU7_HEIGHT)),/" "$CONS" && rm "$CONS.bak" ;;
  0) ;;
  *) echo "expected at most one 'Nu7 => None' (mainnet) in $CONS" >&2; exit 1 ;;
esac
[ "$(grep -c "Nu7 => Some(BlockHeight($NU7_HEIGHT))" "$CONS")" = 1 ] && ! grep -q 'NetworkUpgrade::Nu7 => None,' "$CONS" || { echo "NU7 height patch did not apply" >&2; exit 1; }

cargo build --release --locked --features regtest_support
mkdir -p "$OUT"
cp target/release/zcash-devtool "$OUT/zcash-devtool"
cp Cargo.lock "$OUT/zcash-devtool.Cargo.lock"
cp Cargo.toml "$OUT/zcash-devtool.Cargo.toml"
SUM="$(shasum -a 256 "$OUT/zcash-devtool" | cut -d' ' -f1)"
echo "$SUM  zcash-devtool  (commit $HEAD_SHA, librustzcash ${LRZ:0:7} + mainnet NU7 height $NU7_HEIGHT)" > "$OUT/zcash-devtool.sha256"
echo "$NU7_HEIGHT" > "$OUT/zcash-devtool.nu7-height"
echo "built $OUT/zcash-devtool from $HEAD_SHA with mainnet NU7 height $NU7_HEIGHT"
echo "ZCASH_DEVTOOL_SHA256=$SUM"
