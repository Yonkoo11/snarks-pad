<!-- VERIFIED-INVOCATION: Skill(skill="feynman-auditor") on 2026-11-04 -->
# Feynman raw analysis: creator claim-to-shielded
Scope: creatorCredit.ts, creatorClaim.ts, engine.ts finalizeHarvest/planPayouts, split.ts, zcashPayout.ts, address.ts, Coin.svelte claim flow.
Method used: code read + question framework (purpose, ordering, consistency, assumptions). Method NOT used: full per-function matrix for config.ts and launch route (not read).
Guard consistency: build time checks creator-on-chain + active opt-in; registration checks only fee payer + transfer into keeper ATA + own-balance drop. Asymmetry = H-C.
Inverse parity: claim (build) vs credit (register) are two steps with a gap; if step 2 fails, funds sit with the pad uncredited = H-A.
Hypotheses (initial severity):
- H-A MEDIUM: landed claim, credit registration fails, no UI retry path.
- H-B LOW: sendZcashPayouts throws for >1 chunk on main/test (pre-existing).
- H-C MEDIUM: any wallet can register a credit (no claim instruction required); balance check bypassable via second signer or delegate.
- H-D MEDIUM: delivery cost of credits borne by team reserve then holders; comment said "owed whole".
- H-E LOW: credit under 100000 zats, or idle rounds (finalizeHarvest returns null), leave credit in carry indefinitely.
- H-F MEDIUM (plausible): address check only matches inspect text, not a valid Orchard key.
