#!/usr/bin/env bash
# Apply ops/snarks-description.txt to the live $SNARKS coin on the mainnet instance.
# No arguments, so the long command cannot be split by a terminal paste.
set -euo pipefail
cd "$(dirname "$0")/.."
exec bash ops/fix-coin-description.sh snarksm ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ ops/snarks-description.txt
