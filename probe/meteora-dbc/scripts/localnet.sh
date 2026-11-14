#!/usr/bin/env bash
# Local validator running the MAINNET DBC + DAMM v2 binaries with the MAINNET Solana-ZEC mint cloned in.
# Reads mainnet (program dumps + account reads) only; sends no mainnet transaction.
# The ZEC mint is cloned with its mint authority rewritten to the local payer so test ZEC can be minted.
set -euo pipefail
cd "$(dirname "$0")/.."
D=.localnet; mkdir -p $D
PAYER=$(solana address)
DBC=dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN
DAMM=cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG
ZEC=A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS
DAMM_CONFIG=7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd   # FixedBps25 migration config (SDK constants.ts:109)
[ -f $D/dbc.so ] || solana program dump -u m $DBC $D/dbc.so
[ -f $D/damm.so ] || solana program dump -u m $DAMM $D/damm.so
solana account -u m $ZEC --output json-compact > $D/zec-mainnet.json
PAYER=$PAYER python3 - <<'PY'
import json, base64, os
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
exec solana-test-validator --reset --quiet --ledger $D/ledger --rpc-port 8999 --faucet-port 9901 --gossip-port 8610 --dynamic-port-range 8611-8660 \
  --url m --clone $DAMM_CONFIG \
  --account $ZEC $D/zec-local.json \
  --bpf-program $DBC $D/dbc.so --bpf-program $DAMM $D/damm.so
