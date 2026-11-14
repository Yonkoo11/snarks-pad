<!-- VERIFIED-INVOCATION: Skill(skill="feynman-auditor") on 2026-11-04 -->
# Feynman verified findings
Verification: H-C, H-D, H-E by independent scratch tests that call the real functions (quorumA credit.test.ts 6/6 + credit2.test.ts 2/2; quorumB credit-hostile.test.ts 4/4). H-A, H-B by code trace only. H-F by running the repo's checkZcashAddress; the final `pay` step was NOT run (blocked), so unproven.
| ID | Orig | Verdict | Final |
|----|------|---------|-------|
| H-A | M | trace only, true by reading Coin.svelte 198-207 | MEDIUM, open |
| H-B | L | pre-existing, trace | LOW, open |
| H-C | M | PoC ran (credit 1000000 and 500000) | MEDIUM: pad receives the money, cost is subsidy not theft; open |
| H-D | M | PoC ran (creator gets 9928000 of 10000000; holder bears 2595) | MEDIUM; comment corrected, behavior open |
| H-E | L | PoC ran | LOW, open |
| H-F | M | partial | PLAUSIBLE, open |
Books balance (paid + carry = credit) in every test; no double pay, no wrong rail found.
