# Three directions: SNARKS pad (2026-09-28)

Deviation from the /design skill, named: directions are written as specs here, not three HTML mockups in proposals/. Reason: the owner is asleep, the backend is being built in parallel, and the evaluation below turns on world-fit and legibility, which the specs decide. The winner is prototyped directly in the real stack (Svelte + Vite) and judged from its render.

## A. Fridge door (light paper + night paper)
- World: the drawing is taped to a warm paper page. Base #f5efe2 (paper), ink #2b2420 (crayon black-brown), one brand colour: crayon pink #d23a78 (dark: #f07aa8).
- Type: display "Gaegu" 700 (rounded handwriting, reads as a kid's letters without being a joke font); body "Atkinson Hyperlegible" (built for legibility, the grown-up voice that states facts); mono "JetBrains Mono" only for addresses, sigs, txids, amounts.
- Motif (CF-9): the pizza slice, taken from the mascot. Page scale: a large hatched slice behind the hero drawing. Component scale: every raised panel has one corner cut on a diagonal (clip-path), like a slice. Detail scale: triangle bullets and the progress bar's end cap.
- Signature element: the crayon drawing, taped (two tape strips, 2deg tilt), in the first viewport of Home, Coin (for SNARKS) and Opt-in.
- Comparables used: pump.fun (bar under trade box), Zodl (one binary shield action), Mailchimp (drawing in bursts, calm type elsewhere).

## B. Report card (ruled notebook)
- World: school notebook paper, blue ruled lines at 28px, red margin line; everything written "on the lines". Brand colour: red margin #d8423a.
- Type: "Patrick Hand" everywhere + mono for data.
- Motif: the ruled line and margin at three scales.
- Comparables: StonkFun's rewards counter as a "grade" on the report card; letsbonk short form as a worksheet.

## C. Night crayon (scratch-art dark)
- World: black construction paper, wax crayon colours scratched in. Base #141210, brand pink #ff6fa8 glowing.
- Type: "Caveat Brush" display + Inter body + mono.
- Motif: the scratch line.
- Comparables: pump.fun's dark trading density; Zodl's black/white.

## Evaluation (Norman / Krug / Schoger / Wroblewski)
- Trunk test (Krug): A and B both answer "what site, what page, what can I do" because the nav and mode banner are plain type. C's glow competes with the banner, which is safety copy and must win.
- Legibility of money (Schoger, Norman feedback): B sets prose in a handwriting face, so a trader reads amounts, fees and "not hidden" lines in a kid's hand. That undercuts the one screen that must be read literally (the hidden/not-hidden list). A splits the job: handwriting for headings only, a legibility face for facts, mono for machine output.
- Fit with the real asset: the mascot JPEG is on cream paper (#f3ecdf-ish). On A's paper it sits natively; on C it becomes a bright rectangle on black; on B the ruled lines clash with the drawing's paper.
- Brand risk (review item 3, "do not look like official Zcash"): C drifts toward the dark "privacy" look (Zodl, Zcash). A and B are clearly not Zcash-official.
- Dark must re-earn its place (style.config): C does not; it is habit. A gets a dark theme only as "night paper" because the task requires both themes; the drawing stays on a taped cream card so it never clashes.
- Transplant test: B's notebook works for any edtech product. A's slice motif and taped drawing only work for SNARKS.

## Winner: A, Fridge door
Selected: A. Why: it is the only direction where the real drawing sits natively, money stays legible (facts never in handwriting), and it is unmistakably not the official Zcash brand. Borrowed from B: the treasury epochs table uses hairline rows, not cards (SR-1). Nothing from C.
