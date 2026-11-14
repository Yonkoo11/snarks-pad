# Direction

Audience row: DeFi
Reference 1: uniswap.org
Reference 2: chit.tools

## Direction A: Fridge door, working

The owner's crayon drawing stays taped to the paper it was drawn on, but the first screen is the market, not a poster: under the nav a one-line banner carries the small taped drawing, the headline and one button, and the live market follows at once, a "Closest to graduation" strip of the five coins nearest their Meteora target, the tabs New, Rising, Graduated and All with a sort control and a search box, and the grid of paper coin cards (square image, name, ticker, market cap with its dollar estimate, 24-hour volume, bonded bar, fee tier, badges, age) with a list view and pages, as on Pons and pump.fun. The signature device comes from the product's own noun, rewards that arrive shielded: pink crayon hatching marks what is shielded, and only that: the key before the banner's "Get my rewards shielded" button, the shielded badge on a coin card that has paid shielded rewards, the shielded share of every split bar, the hidden items of the hidden / not-hidden list and the opt-in card; public values are plain ink. The anchor asset sits in the banner as a 64px taped drawing (settling once on load) and gives the page its three colours: the monster's pink #c42f6c, the crayon outline #2b2420 and the cream paper #f5efe2. Explanation moves off the market to its own How it works page, and the footer is a product footer: brand, one true line, Product and Legal columns, the risk notice, the independence line.
Tokens: sizes 12px, 14px, 16px, 20px, display 28px at 1440 and 24px at 390, h2 24px; Gaegu 700 display, Atkinson Hyperlegible 400/700 body, JetBrains Mono 400/500 for machine values only; ground #f5efe2, raised #fbf7ee, ink #2b2420, ink-2 #5e544c, ink-3 #6f6457; accent #c42f6c; radius 3px key squares, 6px controls, 12px buttons and cards, 18px panels, 999px chips and bars; spacing 4px step; one curve cubic-bezier(.16,1,.3,1); interactions 160ms, press 100ms; entrance 700ms once; loops none.
Reference: uniswap.org: the action and its live numbers sit on screen one at every width, so the market (curve progress, market caps, volume) and the one button sit inside the first 720 pixels at 1440, 1280x720 and 390.
Fits: AUDIENCE "Density row: DeFi" and "Uses today 2: pump.fun, the coin list, coin page and buy box every Solana memecoin trader already knows", "Data on screen" items 2 and 3 on the first screen; JUDGE "First 60 seconds" and the UX criterion "utilize blockchain to create great UX for downstream users".

## Direction B: Payout receipt

The first screen is proof before action: the most recent payout round printed as a till receipt in the middle of a white page, "claimed 0.0123 ZEC from 1 coin", then a torn line, with the Solana ZEC leg above the tear (wallet count, total, signatures) and the shielded leg below it (batch count, total, Zcash txid, network fee, "simulated" chip when the swap was simulated). Trade and opt-in buttons sit beside the receipt; the coin list and the drawing come after. The device is the tear between the public stub and the shielded stub, taken from "rewards arrive shielded" and repeated on every epoch row of the treasury page and on the coin page's paid-to-holders block. The anchor asset is a 96px polaroid of the drawing clipped to the receipt's corner, its pink borrowed for the shielded stub only.
Tokens: sizes 12px, 14px, 16px, 24px, display 44px; Atkinson Hyperlegible 400/700 and JetBrains Mono 400; ground #fcfcfa, ink #1a1a1a, ink-2 #55555a, accent #c42f6c for the shielded stub only; radius 4px controls, 8px buttons, 0px receipt; spacing 4px step; one curve cubic-bezier(.16,1,.3,1); interactions 180ms; entrance 600ms receipt slides up once; loops none.
Reference: chit.tools: the public / private split drawn as one recurring device (its tear), and the honest limit stated in the first screen.
Fits: AUDIENCE "Must trust before acting" (the fee really reaches holders, proven by tx ids) and JUDGE "Sponsor screen" (Zcash txids and Solana signatures visible on screen one) and the Zcash track line "integrate with the Zcash blockchain or asset".

## Direction C: Buy box first

A Uniswap-shaped first screen: one line of headline, then a centred, working buy form for $SNARKS (You pay ZEC, You get at least, Trading fee in ZEC with its 60% holder share, Buy button) with the curve bar under it as pump.fun places it; the drawing shrinks to the coin's 64px icon inside the form. Below the form the coin board runs as dense rows. The device is the fee row of every quote, split into holders' share and Meteora's share, with the shielded part hatched, derived from "every trade pays holders"; it repeats on the coin page, the launch page and the treasury rows. The anchor asset is the 64px coin icon only, its pink used for the Buy button.
Tokens: sizes 12px, 14px, 16px, 18px, display 40px; Atkinson Hyperlegible 400/700 only plus JetBrains Mono 400 for amounts; ground #fafaf7, ink #202020, ink-2 #5a5a5a, accent #c42f6c; radius 8px controls, 16px form, 999px buttons; spacing 4px step; one curve cubic-bezier(.16,1,.3,1); interactions 150ms; entrance none; loops none.
Reference: uniswap.org: the working swap form is the hero and the explanation is one sentence under it.
Fits: AUDIENCE "Density row" DeFi and "Uses today" pump.fun (buy box beside the curve), JUDGE Functionality "How well does this Project Submission work?" shown by a working form.

## Pick

Chosen: A
Why: For the DeFi density row the first screen must hold the market and its live numbers, and A is the only direction that puts the whole coin market on screen one the way pump.fun and Pons do (AUDIENCE "Uses today 2: pump.fun, the coin list, coin page and buy box every Solana memecoin trader already knows"), with AUDIENCE "Data on screen" items 2 and 3 (curve progress and market caps on every card, the paid split and next payout in the market line) inside the 1280x720 judge frame, while keeping the owner's drawing, the one brand asset a person made (Brand origin: human), small. The owner's own review of the 2026-10-04 build said it read as "more educational than a launchpad preparing for launch and users"; a market-first screen with the explanation moved to How it works answers that and the UX criterion "utilize blockchain to create great UX for downstream users" with a page a trader already knows how to use, and "How does it stack up against the competition" by showing on screen one what EmberCurve's first screen does not: the coins, their curves, their market caps and where the fee goes. The hatch device gives "shielded" a visual meaning that a 720p video carries.
Lost: B lost because during the hackathon the newest payout round is dust or simulated (plan section 4b), so its hero would lead with a "simulated" chip and tiny amounts, and it pushes "Data on screen" items 1 and 2 (fee, price) below the fold; it also hides the market, which the owner's review asked for. C lost on the Novelty criterion "How unique is this Project Submission's concept": a centred swap form with the drawing shrunk to an icon reads as one more Uniswap clone, and with no wallet connected the judge video's first screen shows an empty form instead of a market.

## Contract

Signature device: pink crayon hatching marks what is shielded and nothing else: the 12px key before the banner's "Get my rewards shielded" button, the "Shielded delivery" badge on a coin card whose holders have been paid shielded, the shielded share in every split bar, shielded totals, the hidden items of the hidden / not-hidden list and the opt-in card; every product surface carries it once (Explore banner key and card badges, Coin paid split, Launch preview key, Shielded steps band, Treasury shielded rule, How it works steps band); the footer and the legal pages are plain ink on purpose.
Motion: one curve cubic-bezier(.16,1,.3,1) for everything; hover and toggles 160ms, press 100ms; one entrance, the taped drawing settling from -4deg to -2deg over 700ms once in the Explore banner; data that arrives moves once and only as far as it changed: prices, market caps and the coin page's curve bar update in place over 240ms, the coin page's curve bar fills to its value once on first paint over 600ms, a new trade row slides in once over 400ms; the compact bars in the grid and strip render at their value with no first-paint animation; tab, sort, view and theme switches animate nothing; loops none (the next-payout countdown changes its text every second without animation).
Ground: light paper #f5efe2 by default because the drawing is crayon on cream paper and recolouring it destroys it; the page follows the OS into a dark night-paper theme #1f1b18 where the drawing stays on its taped cream card, because the owner asked for both themes and holders arrive from X links at night; a sun or moon button beside Connect wallet overrides the OS choice and this browser remembers it (owner request 2026-10-04).
Limits: the How it works page states the hidden / not-hidden list, the payout cadence and minimums and Meteora's powers after graduation in the body face; the Shielded page repeats the list beside the opt-in button; the Launch page says Meteora can pause the graduated pool; the Coin page states the coin's fee tier and venue; every page carries the mode banner and "simulated" labels; the footer carries the risk notice at 16px and the independence line at 14px, nothing apologetic.
Layout: mode banner and nav (Explore, Launch, Shielded, Treasury, How it works; theme button, Launch a coin, Connect wallet); first screen: a compact banner with the small taped drawing, the headline, its one-line explanation and the Get my rewards shielded button, then the Closest to graduation strip, then the tabs New, Rising, Graduated, All with sort, search and the grid or list toggle, then the coin grid; then pages, footer with Product and Legal columns

## Headline

Option 1: The ZEC launchpad whose holder rewards can arrive shielded.
Option 2: Coins on Meteora that pay holders in ZEC, shielded if you opt in.
Option 3: Trade ZEC-paired coins and get your share of the fee as native ZEC in your Zcash wallet.
Picked: 2
Picked by: user

Headline weight: Gaegu at 700, above the 510 default (R3.3), because Gaegu 400 strokes are about half as wide and thin out next to the crayon drawing and in a 720p video played small; Gaegu ships no weight between 400 and 700.
Why option 2 (owner's pick, 2026-10-01): it names the venue (Meteora), the payout (ZEC to holders) and the difference (shielded, by choice) in one sentence, and "if you opt in" keeps it true, since Solana ZEC is the default.

## Surfaces added 2026-10-04 (owner review of the live site)
Explore (Home): the market itself, as above; the hidden list and the fee strip leave the home page.
How it works (#/how): the fee split (the shared FeeSplit), shielded delivery in three steps, the hidden / not-hidden list verbatim, Meteora mechanics, payout cadence and minimums from the engine config, the $SNARKS story (the tribute line lives here), links to the Treasury proofs and the repository.
Legal (#/terms, #/privacy, #/risk): short true pages, no custody, fees as configured, test-mode disclosure, Meteora and NEAR 1Click dependencies, no country-specific claims.
Footer (every page): brand mark, one true line, Product and Legal columns, the risk notice, the copyright line, the X placeholder, the independence line.
Brief hash: 3455c6a7a1cd35f0
