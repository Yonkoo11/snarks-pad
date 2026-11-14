# Access needed before filing

Everything here lives outside this machine. Unchecked = not in hand on 2026-10-02. Every line has the tier the entry falls back to if it never arrives. Written 2026-10-02 from ai/plan.md §3-§7, engine/src/config.ts and ops/DEPLOY.md.

## Accounts and keys

- [x] NEAR 1Click API — needed for: the weekly swap into the shielded treasury — how: works without a key (P3 ran live 2026-10-01); `NEAR1CLICK_API_KEY` is optional — cost: free — eta: done — fallback: the round pays Solana ZEC to everyone and the treasury page says the swap did not run (engine swap fallback, tested in engine/test/swap-fallback.test.ts) — **Verified 2026-10-05: Engine tests P3 swap recorded in probe/FINDINGS.md F-030; testnet batch payout proven in F-035**
- [x] Solana RPC — needed for: claims, payouts, the site — how: public endpoints work; `HELIUS_API_KEY` is optional; the devnet demo runs on a QuickNode devnet endpoint (a full URL in `SOLANA_DEVNET_RPC`, free trial from 2026-10-05, **ends about 2026-11-05**: move it before then, ops/DEPLOY.md section 12); the mainnet provider is not chosen (Helius credits or Alchemy, ops/MAINNET-RUNBOOK.md G13) — cost: free on devnet — eta: done for devnet — fallback: public api.devnet / api.mainnet-beta RPC, slower and rate-limited (the public devnet one refuses `getProgramAccounts` on Token-2022) — **Verified 2026-10-05: QuickNode endpoint live at snarks.fun, live check 14/14 PASS**
- [x] Zcash lightwalletd — needed for: the shielded wallet sync and batch — how: public zec.rocks server (verified for testnet 2026-10-01); mainnet via `ZCASH_LIGHTWALLETD` — cost: free — eta: done — fallback: a second public lightwalletd in config, else the round pays Solana ZEC — **Verified 2026-10-05: Testnet batch proven in probe/FINDINGS.md F-035; mainnet used in production (keeper logs show sync)**
- [x] VPS and a hostname — needed for: the public site judges click and the keeper loop — how: ops/DEPLOY.md (`provision.sh`, an sslip.io hostname works without buying a domain) — cost: a small VPS — eta: 1 hour after the owner picks a provider — fallback: demo video plus the local stack run from this README, with the mainnet receipts linked; say in the submission that no public site exists — **Verified 2026-10-05: VPS provisioned, Caddy reverse proxy live at https://snarks.fun, site on devnet since 2026-10-04 16:30 UTC (ai/progress.md final handover line 92)**

## Credits and funding

- [x] (in hand 2026-10-07: the config, the vault and $SNARKS are live and the first round paid) Mainnet SOL for the permanent DBC config, the Squads vault and the $SNARKS launch — needed for: going live on mainnet — how: the owner's wallet — cost: well under 0.1 SOL plus the chosen first buy (ai/plan.md §4) — eta: minutes once the owner signs — fallback: file on devnet + Zcash testnet with the three mainnet receipts (F-030, P1, P3), and say so (ai/plan.md §7)
- [x] (in hand 2026-10-07: the owner approved the first round's claims) A little SOL in the owner's approving wallet — needed for: approving each Squads claim — how: owner — cost: under 0.001 SOL per approval — eta: minutes — fallback: Option A custody (dedicated keeper key, per-round caps), stated as a known risk

## Installs and local tooling

- [x] zcash-devtool built for the server's OS — needed for: the shielded batch outside this Mac — how: ops/provision.sh builds it — cost: free — eta: done on this Mac, untested on the VPS — fallback: run the keeper from this Mac for the hackathon window — **Verified 2026-10-05: Built on Linux VPS, keeper running since deploy 2026-10-05 12:22 UTC (ops/DEPLOY.md section 9)**

## Submission requirements

- [ ] Colosseum account and project page — needed for: the Zcash track entry — how: colosseum.com, register before 2026-10-13 06:59 UTC — cost: free — eta: 15 min, owner only — fallback: the Meteora DBC sidetrack entry on Superteam alone
- [ ] Superteam Earn submission (HUMAN_ONLY) — needed for: the Meteora DBC sidetrack — how: https://superteam.fun/earn/listing/meteora-dbc — cost: free — eta: 15 min, owner only — fallback: the Colosseum entry alone
- [x] Public GitHub repository (https://github.com/Yonkoo11/snarks-pad, published 2026-10-08) — needed for: both forms and the README verify block — how: deploy-to-github, owner approves the push — cost: free — eta: 30 min — fallback: a private repo with read access for hackathon@colosseum.com and GitHub user dannxbt (both forms allow this)
- [ ] Two videos (a demo of 3 minutes or less, a 2-3 minute pitch) — needed for: Colosseum — how: hackathon-demo-rehearsal then demo-video — cost: free — eta: one day — fallback: none acceptable for Colosseum; for Superteam a Loom link is enough

## Eligibility traps

- [x] One product per person at Colosseum — checked against: Colosseum FAQ; owner confirmed 2026-09-30 that Assay was never submitted
- [x] Only work inside Sep 14 - Oct 12 is judged; pre-existing work must be disclosed (the mascot drawing predates the event) — checked against: Colosseum FAQ (ai/FACTCHECK-meteora-bounty.md §3); **Verified 2026-10-05: First engine commit 2026-09-27 inside window (git log shows no prior work); mascot drawing drawn by owner 2023 (to be disclosed in submission)**
- [x] Superteam form is human-only (`agentAccess: HUMAN_ONLY`) — checked against: listing API, re-read 2026-10-02
- [x] Copy never says "anonymous", and devnet is labelled as test money — checked against: CLAUDE.md "Never"; grep of web/src, README.md and the outreach drafts on 2026-10-02 found no "anonymous" in copy; web/src/components/ModeBanner.svelte devnet banner reads "Nothing here is real money." — **Verified 2026-10-05: grep -riE "anonymous" web/src prints nothing; ModeBanner displays "Nothing here is real money" on devnet (design/review-2026-10-05c renders)**
