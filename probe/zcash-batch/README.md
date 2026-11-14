# F-032 / F-035 probe: one Zcash tx, N shielded recipients (Ironwood pool since NU6.3)

Local regtest chain. zebrad (node) + zainod (light-client server) + zcash-devtool
(light wallet, librustzcash). One operator wallet is funded by Orchard coinbase,
then pays N separate recipient wallets in ONE transaction built from a ZIP-321
multi-payment URI. Each recipient wallet has its own seed and database and must
find its own note by trial decryption.

Results: `../FINDINGS.md` section F-032. Raw run logs: `evidence/`.

## Why regtest and not testnet
- testnet.zecfaucet.com: NXDOMAIN (dead).
- fauzec.com: Cloudflare Turnstile on the claim form. It also says API claims can
  skip the check "for now"; we did not use that, because it skips the human check.
- zcashfaucet.jinolabs.xyz: in-browser proof-of-work, a bot check. Not solved.
- Docker (OrbStack) would not start without sudo, so everything is built with cargo.

## Build (once, about 10 min on an M-series Mac)
```bash
mkdir -p work/bin
cargo install --locked zebrad --version 6.4.2 --root /tmp/zc   # node
cargo install --locked zainod --version 0.10.0 --root /tmp/zc  # indexer / lightwalletd gRPC
git clone https://github.com/zcash/zcash-devtool && cd zcash-devtool
git checkout 5a26ee8        # commit tested, 2026-08-28
cargo build --release --features regtest_support
cp target/release/zcash-devtool /tmp/zc/bin/zebrad /tmp/zc/bin/zainod <probe>/work/bin/
```
Needs `protoc` (Homebrew) for the gRPC builds.

## Run
```bash
./run.sh 20      # fresh chain, operator + 20 recipient wallets, one payout tx, verify
./run.sh 100     # same with 100
./limit.sh 500   # after ./run.sh 100, nodes still up: 500 payments in one tx
```
`run.sh` wipes `work/wallets`, `work/logs` and the chain each time (zebrad state is
ephemeral). It leaves zebrad and zainod running; stop them with
`pkill -f 'config/zainod.toml'; pkill -f 'config/zebrad.toml'`.

## Files
```
config/zebrad.toml               regtest, NU5/NU6/NU6.1/NU6.2/NU6.3 (Ironwood) at height 1, RPC 18232, no cookie auth
config/zainod.toml               fetch backend over zebrad JSON-RPC, gRPC on 8137
config/activation-heights.toml   the same heights for the wallets (must match zebrad)
run.sh                           end-to-end probe, writes evidence/run-N<N>-<time>.txt
limit.sh                         size follow-up, writes evidence/limit-N<N>-<time>.txt
work/                            binaries, wallets, age identities, logs (gitignored, throwaway)
```

## Gotchas hit
- A wallet cannot be created at chain height 0. Mine block 1 first (to Zebra's
  example regtest UA, which nobody here holds).
- zainod lags the node by a few seconds. `wallet init` either errors or hangs
  until it has the block, so the scripts retry with a timeout and sync until the
  wallet reaches the node's tip.
- Received notes show under Balance at once but count as Ironwood *spendable*
  only after 10 confirmations (wallet default). Detection is checked at 1 conf from
  `list-tx`, spendability at 11 confs.
- `generate-address` on one account fails after about 10 fresh addresses
  (transparent gap limit, because every UA it makes has a transparent receiver).
  This is why `limit.sh` spreads addresses over 100 wallets.
- `--target-note-count 1` stops the wallet splitting change into extra notes, so
  actions = recipients + 1 change.

## Ironwood (NU6.3), 2026-09-30
Regtest now activates NU6.2 and NU6.3 at height 1 in both `config/zebrad.toml`
(`"NU6.2" = 1`, `"NU6.3" = 1`) and `config/activation-heights.toml` (`nu6_2 = 1`,
`nu6_3 = 1`), because mainnet stopped accepting new Orchard-pool outputs on
2026-07-28. The scripts read the `ironwood` object and `(Ironwood)` outputs.
Results: `../FINDINGS.md` F-035. The 2026-09-27/28 evidence files are the old
Orchard-pool runs (F-032).
