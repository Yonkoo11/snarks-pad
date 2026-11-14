# Brief: SNARKS pad, Colosseum Crypto World's Fair (Zcash track) product demo

One message: a launchpad where every coin is quoted in ZEC and the trading fee is paid to the people holding the coin, in their own shielded Zcash wallet if they opt in.
Viewer: the Colosseum review panel (startup judges reading a venture pitch, then the Zcash-track reviewers who know wallets and shielded pools), watching the demo after the pitch video; secondarily the Meteora sidetrack judge, who scores depth of DBC and DAMM v2 use.
Where it plays: judge panel, asynchronous, sound on, 720p on a laptop (design/JUDGE.md: "video at 720p first, then the live link on a laptop").
Watch budget: up to 3 minutes by rule ("a product-demo video of no more than three minutes explaining how the product works", colosseum.com/hackathon FAQ); judges say to show it working within about 90 seconds, so the money shot lands before 1:30 and the cut runs about 2 minutes.
Criteria (Rules PDF section 8, no weights published): (a) Functionality, how well it works and code quality; (b) Potential impact; (c) Novelty; (d) UX, how blockchain creates great UX for downstream users; (e) Open source and composability; (f) Business plan. FAQ adds Product + Execution ("How well does the product work? How does it stack up against the competition?") and Traction. Zcash track: "10 of the best products that integrate with the Zcash blockchain or asset". Meteora sidetrack: depth of Meteora integration, technical execution, originality beyond the meme-stock meta, impact, traction (superteam.fun listing meteora-dbc).
Must show: Zcash working and named (the shielded batch transaction and what it hides), Meteora DBC working and named (the pool, the fee, the launch window, graduation to DAMM v2), the real product in use on the live sites, what is on chain and what is not (research D4), no IDE.
Proof that exists: mainnet round 1 on 2026-10-07 (two Squads claims, one 1Click swap of 230,081 zats in and 205,081 out, one shielded batch to the two opted-in wallets), listed on https://snarks.fun/#/treasury; the test site with three devnet coins and free test money; the launch form, the buy quote with the fee in ZEC, the shielded opt-in page; 1,450 tests; the public repository https://github.com/Yonkoo11/snarks-pad.
Product type: trading / DeFi (a launchpad with a payout engine).
Owned assets: the site's paper and ink palette (#f5efe2, #2b2420, pink #c42f6c, dark pink #f07aa8), Gaegu and Atkinson Hyperlegible, the owner's crayon mascot (web/public/mascot.jpg), the Treasury page with real transaction ids, the fee card numbers.
Voice and tone: plain, exact, dry (the site's own copy: one line per fact, "what is hidden and what is not"); never salesy, never "anonymous".
Top objection: "this is a six-line change, swap the payout asset to ZEC" (Zcash forum 57405 post 4) and, from the DeFi judge, "snipers and a rug after graduation". Answered by the batched shielded payout with a receipt memo per output, the launch window written into the pool config, locked liquidity at graduation and the 2-of-3 vault.
Comparable videos: the Fraudsworth pitch (2:07, text only: mechanism first, then live numbers, then what was built in the window; we copy the order, not the tone); EmberCurve has no demo video found (its site is a landing page; we show the product moving instead of a landing page); the house Quorum demo (the approved bar: hook-ghost, flip, device, cards, close on the product; we keep that craft and change the story).

```rules
brief: none
length: 60-180
voice: human
music: none
required: Meteora, Zcash
```

Demo rules (demo-video skill, 2026-10-10): Colosseum has no brief file in ~/.claude/skills/hackathon-briefs/, so `brief: none`; the rules above come from the Colosseum FAQ (a product-demo video of no more than three minutes) and the skill's demo defaults (no music for a judged demo; the owner's own recording, cleaned and joined by video/engine/join-voice.sh; `voice: human` since 2026-10-12, the Kore guide voice was the stand-in before that). The teaser craft named under "Comparable videos" (hook-ghost, flip, cards) belongs to brag-slim and is not used here: the demo is the live product in use, start to end.
