# F-037 probe: fee_claimer behind a Squads v4 vault

Answers: can the DBC `fee_claimer` (permanent once a config exists) be a Squads v4 vault PDA, so a hot keeper key can only propose and execute claims while the owner's wallet approves? Findings table and verdict: `../FINDINGS.md` section F-037. Devnet only; mainnet never written.

Squads program `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`, id checked against `Squads-Protocol/v4` README (mainnet and devnet lines) and `declare_id!` in `programs/squads_multisig_program/src/lib.rs:36`; `solana program show -u d` shows it deployed. SDK `@sqds/multisig` 2.1.x, DBC SDK 1.5.13, cp-amm SDK 1.5.1 (same pins as `../meteora-dbc`).

## Run
```bash
cd ~/Projects/snarks-launchpad/probe/squads-custody
npm install                       # bun install hung in ../meteora-dbc; npm worked
solana balance                    # payer = Solana CLI default keypair, about 0.06 SOL is spent on rent/fees, the rest is moved into stand-in wallets
CLUSTER=devnet bun src/custody.ts # ~4 minutes; public RPC prints 429 retries, harmless
```
Stand-in wallets (A owner, B backup, K/K2/K3 keepers, trader, attacker) are generated into `.keys/` (gitignored, mode 0600) and never printed. The run resumes from `.keys/state-devnet.json`; delete it plus `.keys/squads-create-key.json` for a clean rerun. Output: `results/squads-custody-devnet-<ts>.json` (every signature, per-wallet lamport deltas, every rejection with its program error).

## What the script does
1. `multisigCreateV2`: A (all), B (all), K (Initiate+Execute, no Vote), threshold 2, rent collector = A.
2. `createConfig` with `feeClaimer = vault PDA (index 0)`, stand-in 8 dp quote mint, flat 1% fee; pool with Token-2022 base; trades accrue partner fee.
3. K creates a vault transaction wrapping `claim_partner_trading_fee` (receiver = K's quote ATA) and its proposal; approvals; K executes; accounts closed (rent goes to A).
4. Negative tests N1..N5 and the K to K2 member swap by config transaction; then a keeper with Vote (K3) variant.
5. Curve fill, permissionless migration to DAMM v2 (partner position owner = vault), DAMM buy, `claim_position_fee2` through the vault.

Files: `src/custody.ts` (flow), `src/squads.ts` (send/propose/approve/execute/close helpers, records every signature), `src/common.ts` (copied from `../meteora-dbc`).
