# F-038 / F-039 probes: fee scheduler as a snipe tax, pool creator other than the payer

Findings are in `../FINDINGS.md` (sections F-038 and F-039). This folder holds the raw results the scripts wrote; the scripts live in `engine/scripts/probe-f038.ts` and `engine/scripts/probe-f039.ts`.

Devnet only. Each script checks the cluster's genesis hash and refuses anything else. The payer is the Solana CLI default keypair (`PROBE_PAYER_KEYPAIR` overrides). The scripts create their own 8-decimal quote mint and their own throwaway DBC configs; they import no database module and touch no tier config, no engine key and no engine state. The Helius devnet endpoint is picked up by the engine's own config loader (`PAD_MODE=devnet`); the key never reaches a log.

## Commands (run from `engine/`)
```bash
PAD_MODE=devnet bun scripts/probe-f038.ts                                   # 50% -> 1% over 60 s in 12 x 5 s, buys at t=0 / t+5 / t+32 / t+66 / t+103, partner claim, fill, migrate
PAD_MODE=devnet bun scripts/probe-f038.ts --periods 10 --no-migrate         # the same window in 10 x 6 s (ends exactly at 1%)
PAD_MODE=devnet bun scripts/probe-f038.ts --periods 10 --no-migrate --first-swap-min-fee   # plus enable_first_swap_with_min_fee on the config
PAD_MODE=devnet bun scripts/probe-f039.ts                                   # N1, N2 (free), P1, P2 (one pool each); --only idl,negative runs the free part
```
Part 1 of probe-f038 (the scheduler arithmetic, SDK acceptance, the 60 s fee table for linear and exponential) runs before anything is sent and needs no SOL.

## Results written here
| File | Run |
|---|---|
| `results/f038-devnet-1791163508518.json` | 12 x 5 s, with migration (config `4GioHb2U...`, pool `5xTYfwEy...`, DAMM v2 pool `Fz225AKN...`) |
| `results/f038-devnet-10periods-1791163919781.json` | 10 x 6 s (config `Dh9HkpGk...`, pool `J1WTxUbL...`) |
| `results/f038-devnet-10periods-firstswapminfee-1791164213335.json` | 10 x 6 s with the first-swap-min-fee flag |
| `results/f039-devnet-1791163655509.json` | full F-039 run (P1 pool `HWfT2m7d...`, P2 pool `DjahSf8F...`); its IDL lookup used the wrong case and printed "not in IDL" |
| `results/f039-devnet-idl-negative-1791163795251.json` | the free F-039 steps rerun with the IDL lookup fixed and the full refusal texts |

Cost: 0.0348 SOL (12-period run incl. migration), 0.0183 SOL (each 10-period run), 0.0194 SOL (F-039 full run). Devnet airdrops (public faucet and the RPC provider's) refused on the day, so the payer was topped up with 0.15 devnet SOL from the pad's devnet test-money faucet key, signature `425hY12qQD7RvTrRWs6pHKYx1DDdqKWmaSvm1mF5JXWgjXg6WgTyQcc5sHU6n2hrvT6C5hu3ssAKietKXF5z7doK`. Test money only; no mainnet key was involved.
