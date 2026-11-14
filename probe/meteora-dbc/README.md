# F-036 probe: Meteora Dynamic Bonding Curve as the launch layer

Answers: can DBC replace Raydium LaunchLab for the ZEC launchpad (Solana-ZEC quote, a per-trade fee stream we can pay to holders, migration). Findings and the side-by-side with F-031 are in `../FINDINGS.md` (section F-036).

Payer is the Solana CLI default keypair (loaded to sign, never printed). Throwaway buyer wallets live in `.keys/` (gitignored). Devnet and a local validator only. Mainnet is read, never written.

Sources checked out into `vendor/` (gitignored): `git clone --depth 1 https://github.com/MeteoraAg/dynamic-bonding-curve vendor/program` (commit f552f20) and `.../dynamic-bonding-curve-sdk vendor/sdk` (a28b723). SDK used: `@meteora-ag/dynamic-bonding-curve-sdk` 1.5.13, `@meteora-ag/cp-amm-sdk` 1.5.1.

## Setup
```bash
cd ~/Projects/snarks-launchpad/probe/meteora-dbc
npm install            # bun install hung here; npm worked
solana config get      # RPC devnet; a full run costs ~0.05 SOL of rent
```

## 1. Devnet (DBC `dbcij3...` and DAMM v2 `cpamdp...` are deployed there)
```bash
CLUSTER=devnet bun src/dbc-flow.ts
# config -> Token-2022 pool + first buy -> buy -> wallet transfer -> sell -> claim partner fee -> fill curve
# (stage 1 result saved before migration), then:
CLUSTER=devnet RESUME=results/devnet-stage1-<ts>.json bun src/dbc-flow.ts   # migrate -> DAMM v2 buy -> claim LP fee
```
The quote mint is one we create (8 dp, classic SPL): DBC has no quote whitelist, so this needs no permission.

## 2. Localnet with the MAINNET binaries and the REAL Solana-ZEC mint
```bash
bash scripts/localnet.sh &     # dumps DBC + DAMM v2 from mainnet, clones DAMM config 7F6d..., clones ZEC mint with mint authority = local payer
sleep 60                       # ports 8999/9901/8610 so it can run beside engine's validator on 8899
CLUSTER=local bun src/dbc-flow.ts
CLUSTER=local RESUME=results/local-stage1-<ts>.json bun src/dbc-flow.ts
pkill -f "rpc-port 8999"
```
Local only: the DBC pool-authority PDA is funded with 1 SOL by the script. `flash_rent.rs:12` borrows lamports from it during migration. On mainnet it already holds ~68.7 SOL (devnet ~99.2 SOL), so this is not something a pad does.

## 3. Mainnet read-only
```bash
bun src/census.ts                      # configs whose quote_mint = Solana ZEC (getProgramAccounts memcmp offset 8)
bun src/config-sample.ts <configId>    # decode one config, count its pools
```
Outputs from the recorded runs are in `results/`. Public RPC rate-limits (429 retries are normal); a per-config pool census over all 380 configs was abandoned for that reason.
