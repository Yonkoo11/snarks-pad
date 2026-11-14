# F-031 probe: LaunchLab + Solana-ZEC quote + Token-2022 transfer fee

Answers: can a new pad launch on Raydium LaunchLab quoted in Solana ZEC with a transfer tax it can harvest, swap, and distribute. Findings are in `../FINDINGS.md` (section F-031).

Payer is the Solana CLI default keypair. Scripts load it to sign and never print it. Devnet and a local validator only; mainnet is read, never written.

## Setup
```bash
cd ~/Projects/snarks-launchpad/probe/launchlab
npm install            # or bun install
solana config get      # RPC must be devnet; ~0.1 SOL per full run
```

## 1. Devnet, real Raydium devnet program (SOL quote; devnet has no ZEC config)
```bash
bun src/probe.ts                                   # platform config (first run only) -> Token-2022 launch w/ 1% fee + buy -> 2nd buy -> transfer -> harvest -> sell tax for quote
RAISE=100000000 BUY=150000000 bun src/probe.ts     # tiny raise: the create+buy fills the curve (2nd buy then fails with 2505, expected)
bun src/pool-status.ts <poolId> devnet 15          # wait for Raydium's devnet migrator (took ~6 min)
bun src/post-grad.ts <mintA> <cpmmPoolId>          # CPMM buy/sell -> harvest via mint + accounts -> sell tax for quote on CPMM
```
Find the CPMM pool id in the migrate tx (`solana confirm -v <sig> -u d`, the account owned by `DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb`).

## 2. Localnet with the MAINNET LaunchLab binary + MAINNET Solana-ZEC config
```bash
bash scripts/localnet.sh &      # dumps LanMV9... from mainnet, clones config E2fd24... and CPMM config, clones the ZEC mint with its mint authority set to the local payer
sleep 40
CLUSTER=local bun src/probe.ts  # same flow, quote = A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS (8 dp)
pkill -f solana-test-validator
```

## 3. Mainnet read-only checks
```bash
bun src/list-configs.ts mainnet                                           # all 573 global configs (one per quote mint/curve/index)
bun src/zec-config-access.ts E2fd24QycuwszEK8WyU8CgtCfp5bUkTMenUthzgShJxA  # requires_platform_auth flag + access grants
bun src/zec-pools-mainnet.ts                                              # ZEC-quoted pools by platform
bun src/sample-platform-mints.ts <platformId> 10 [trading-first]          # base-mint fee bps + authorities
bun src/authority-activity.ts <feeAuthority> 25                           # what a platform's fee keeper actually runs
bun src/read-platform.ts <platformId>                                     # fee split + LP scales
```
Public RPC rate-limits (429 retries are normal). Outputs from the recorded runs are in `results/`.
