# References (Phase 1, 2026-10-01)

AUDIENCE Density row: DeFi. The two INDEX sites on that row are uniswap.org (ref-1) and chit.tools
(ref-2), measured today with measure.cjs (design/measure/ref-1, ref-2). Also measured, outside the
gate: the AUDIENCE "Uses today" sites and the competitors the owner named (EmberCurve ref-ember,
pump.fun ref-pump, StonkFun ref-stonk, Zodl ref-zodl) and our current build (design/measure/before).
Every number below is copied from the summary.json of that folder. PNGs opened for all seven.

## uniswap.org (DeFi), ref-1
Signature device: the working swap form is the hero, centred under a one-line headline and ringed by blurred token icons.
Measured 1440: 4 sizes carry 80% (16, 24, 14, 18px); 7 text colours carry 80%; radii top 3 carry 67% (50%, 20px, 999999px);
  spacing 98% on 2px; most-used interaction 200ms; 5 custom curves; primary CTA in first viewport: yes; 1 family (Basel);
  main reading text 24px; 33 looping animations. 390: 4 sizes, 5 colours, CTA yes.
What it does with the core object: the swap (sell amount, buy token, "Get started") is the first screen; the explanation is one sentence under it.
Take: the action form is on screen one at every width, and its quote (what you pay, what you get, the fee) is the thing the eye lands on.
Leave: the floating blurred token icons (decoration that loops; R6.6 says a loop must carry information) and the per-section accents (R4.2: one accent).

## chit.tools (DeFi), ref-2
Signature device: a jagged vertical tear splitting the two-part headline ("Trade loud." / "Fund quiet."), reused on card edges.
Measured 1440: 12 sizes carry 80% (11, 13, 15, 14.5, 14px...); 10 text colours carry 80%; radii top 3 carry 98% (2px, 9999px, 12px);
  spacing 100% on 2px; most-used interaction 150ms; 6 custom curves; primary CTA in first viewport: yes; 3 families
  (mono, body, display); main reading text 15px; 19 loops. Over budget on R3.1 and R4.1 itself.
What it does with the core object: public vs private is the page's whole structure: one device (the tear) states the split, and its own honest-limit label ("private, not ..." in tracked caps) sits in the first screen.
Take: the public / private split drawn as one device that recurs, and the honest limit in the first screen, not the footer.
Leave: near-black ground with a single vermilion accent (RULEBOOK section 8 second wave), tracked all-caps eyebrows and mono label chrome, 12 sizes and 10 colours (over our budget).

## Uses today and competitors (measured, not gate references)
- embercurve.fun (ref-ember): dark split-screen chooser (Solana / Robinhood Chain), 3 sizes and 2 colours carry 80% at 1440, CTA yes, 50 loops, 9 custom curves. The ZEC pad that already pays holders; nothing on its first screen shows a payout or a fee number. Our gap to own: the payout record on screen one.
- pump.fun (ref-pump): terms modal and cookie banner over a dark feed; 2 sizes (12, 14px) carry 80%. Users know its coin row (image, name, ticker, market cap, curve %) and the buy box beside the curve bar.
- stonkfun.xyz (ref-stonk): terms-of-use wall covers the whole first screen at all three widths.
- zodl.com (ref-zodl): white, purple button, one phone mock with "Transparent Balance Detected / Shield", the one-tap shield action. "unstoppable private money" is the copy our rules ban.

## Our build (before), gaps Phase 3 closes
- R7.1 primary CTA in first viewport: 1440 no (nav button only), 1280 no; 390 yes. The SNARKS card's "Trade $SNARKS" sits below the fold behind a 7-line lede. Uniswap and chit both have the action on screen one.
- Surfaces (design/surfaces.md): Meteora venue and pool id not shown on the coin page; total paid to holders not on Home's first screen.
- Fonts 3 (Atkinson Hyperlegible, JetBrains Mono, Gaegu), sizes 3, colours 3, radii top 3 90%, 2px grid 100%, 160ms, 2 curves, reduced motion 1, 0 loops: all inside budget already.
