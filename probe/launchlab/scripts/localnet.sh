#!/usr/bin/env bash
# Local validator running the MAINNET LaunchLab binary with the MAINNET Solana-ZEC global config cloned in.
# Reads mainnet (program dump + account reads) only; sends no mainnet transaction.
# The Solana-ZEC mint is cloned with its mint authority rewritten to the local payer so test ZEC can be minted.
set -euo pipefail
cd "$(dirname "$0")/.."
D=.localnet; mkdir -p $D
PAYER=$(solana address)
LAUNCHLAB=LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj
ZEC=A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS
ZEC_CONFIG=E2fd24QycuwszEK8WyU8CgtCfp5bUkTMenUthzgShJxA
CP_CONFIG=D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2   # mainnet CPMM config index 0
[ -f $D/launchlab.so ] || solana program dump -u m $LAUNCHLAB $D/launchlab.so
solana account -u m $ZEC --output json-compact > $D/zec-mainnet.json
PAYER=$PAYER python3 - <<'PY'
import json, base64, os
from pathlib import Path
import hashlib
B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
def b58d(s):
    n=0
    for c in s: n=n*58+B58.index(c)
    return n.to_bytes(32,'big')
j=json.load(open('.localnet/zec-mainnet.json'))
d=bytearray(base64.b64decode(j['account']['data'][0]))
d[0:4]=(1).to_bytes(4,'little'); d[4:36]=b58d(os.environ['PAYER'])   # COption<Pubkey> mint_authority
j['account']['data'][0]=base64.b64encode(bytes(d)).decode()
json.dump(j,open('.localnet/zec-local.json','w'))
print('zec mint cloned, decimals', d[44], 'mint authority -> local payer')
PY
exec solana-test-validator --reset --quiet --ledger $D/ledger \
  --url m --clone $ZEC_CONFIG --clone $CP_CONFIG \
  --account $ZEC $D/zec-local.json \
  --bpf-program $LAUNCHLAB $D/launchlab.so
