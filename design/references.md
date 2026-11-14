# References (Phase 1, U6 2026-10-18)

AUDIENCE Density row: trader. The one INDEX site on that row is app.hyperliquid.xyz/trade (ref-4); the nearest row is DeFi, whose
uniswap.org (ref-1, measured 2026-10-01) is the quote-before-confirm reference. Measured outside the gate: pump.fun (ref-3,
the AUDIENCE "Uses today 2" terminal; a welcome modal sits over its render, the CTA count ignores it) and our current build
(design/measure/u6/snarks_fun, u6/coin). Axiom was behind a Cloudflare bot wall and is dropped. Numbers are from each summary.json;
the 1440 PNGs of pump.fun, Hyperliquid and our Explore and coin pages were opened.

## app.hyperliquid.xyz/trade (Trader / Dashboard), ref-4
Signature device: one dense terminal screen, the chart, the order book, the trades tape and the order form side by side with no headline at all.
Measured 1440: 1 size carries 80% (12px), 5 sizes in all; 5 text colours carry 80%; radii top 3 carry 86% (8px, 50%, 5px);
  spacing 85% on 2px; most-used interaction 200ms; 0 looping animations; primary CTA in first viewport: yes (Connect, teal on near-black).
What it does with the core object: the price and the order form share the first screen with the live tape; nothing sits above them.
Take: one 12px size on every row and cell, with tabular figures, so a column of numbers reads as a column.
Leave: the near-black teal ground and the 8px radius (our paper ground is the brand and the crayon drawing needs it), and the order types we do not have.

## uniswap.org (DeFi), ref-1
Signature device: the working swap form is the hero and its quote (what you pay, what you get, the fee) is what the eye lands on.
Measured 1440: 4 sizes carry 80% (16, 24, 14, 18px); 7 text colours carry 80%; radii top 3 carry 67%; spacing 98% on 2px;
  most-used interaction 200ms; 33 looping animations; primary CTA in first viewport: yes.
What it does with the core object: the form and its quote are on screen one at every width.
Take: the buy quote (you pay, you get at least, fee in ZEC) stays visible beside the chart and never scrolls away.
Leave: the floating token icons and the loops (R6.6), and the per-section accents (R4.2).

## pump.fun terminal (not in INDEX), ref-3, outside the gate
Signature device: panels of live rows (Trending list, Hot callouts, Leaderboard) each a 12px row with a green or red change figure.
Measured 1440: 2 sizes carry 80% (12, 14px), 5 in all; 3 text colours carry 80% (one of them green #4ade80); radii top 3 carry 99%
  (9999px, 6px, 4px); spacing 77% on 2px; most-used interaction 150ms; 0 looping animations; primary CTA in first viewport: yes.
Take: every coin is a row with its image, ticker, price, market cap and a signed change, so thirty coins fit one screen.
Leave: the welcome modal, the cookie banner and the terminal chrome (side rail, leaderboard); we have 5 coins, not 5000.

## Our build before U6 (u6/snarks_fun, u6/coin, 1440)
Explore first screen: the banner (about 400px of headline, copy, two buttons and a 260px taped drawing) fills the first 450px; the market list starts below it,
so at 1440x900 the viewer sees 4 strip cards and 3 trades. Coin page: price chart, a 5-stat row, tabs; the buy box sits right but its 16px
paper controls are about 2x the row height of the references. Gap Phase 3 closes: numbers above the fold, row height, one workhorse size,
signed change figures, the buy quote beside the chart.
