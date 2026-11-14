# Direction

U6 rewrite, 2026-10-18, for the trader row. The Fridge door direction of 2026-10-01 is kept in design/direction-2026-10-01-fridge.md and stays the look of Home's banner and the shielded story.

Audience row: trader
Reference 1: app.hyperliquid.xyz/trade
Reference 2: uniswap.org

## Direction A: Terminal on paper

Explore and the coin page become one dense screen on the same cream paper: the banner shrinks to a 64px strip (taped drawing, the headline, one button) and the coin table starts inside the first 200px, one 36px row per coin with its image, ticker, price, a signed 24h change in green or red, market cap, volume, holders, curve progress and age, sortable by any column, next to the live trades tape. The coin page puts the chart, the trades tape and the buy box on one screen at 1440, the box carrying the quote (you pay, you get at least, fee in ZEC) at 12px beside the chart. The signature device is the crayon hatching on what is shielded, still the only decorated thing in a table of plain numbers. The anchor asset keeps the banner's taped drawing at 64px and supplies pink #c42f6c for the one accent, the crayon outline #2b2420 for ink and cream #f5efe2 for the ground; green and red appear only for direction and profit and loss.
Tokens: 12px workhorse for rows and numbers, 14px for names and form labels, 16px body prose, 20px coin title, display 24px; Gaegu 700 for the banner and coin title only, Atkinson Hyperlegible 400/700, JetBrains Mono 400/500 tabular for every number; ground #f5efe2, raised #fbf7ee, ink #2b2420, ink-2 #5e544c; accent #c42f6c, up #1e7a46, down #b3261e; radius 3px, 6px rows and controls, 12px panels, 999px chips and bars; spacing 4px step, row height 36px; one curve cubic-bezier(.16,1,.3,1); interactions 160ms, press 100ms, data 240ms.
Reference: app.hyperliquid.xyz/trade: one 12px size on every row with tabular figures and no headline above the product, so the table and the tape are the first screen.
Fits: AUDIENCE "Density row: trader" and "Data on screen" items 2 and 4 (price, market cap, curve progress, the buy quote); JUDGE "Coin page: Trades on Meteora DBC with the pool id and the curve bar, and the buy quote's fee in ZEC".

## Direction B: Night terminal

Explore and the coin page take a teal-tinted near-black ground in both themes, as on Hyperliquid, with the table, a candle chart, an order-book style tape and the buy box in 8px panels; the drawing shrinks to a 32px avatar and the pink accent becomes a neon green call to action. Numbers are 12px mono with green and red change figures and the page reads as a trading terminal from the first pixel, so a degen who lives on terminals needs no learning. It would cost the brand: the crayon drawing and the paper are what the owner drew and what Home and the shielded story use, so a dark neon market behind a paper home reads as two products.
Tokens: 12px and 14px only, 20px coin title, display none; Atkinson Hyperlegible 400/500 and JetBrains Mono 400; ground #0f1a1c, raised #162427, ink #d2dad7, accent #50d2c1, up #50d2c1, down #ed7088; radius 5px, 8px panels, 50% avatars; spacing 4px step, row height 28px; one curve cubic-bezier(.4,0,.2,1); interactions 200ms, data 240ms.
Reference: app.hyperliquid.xyz/trade: the teal-tinted near-black ground, 8px radius and 28px rows for the densest read.
Fits: AUDIENCE "Uses today 2: pump.fun, the coin list, coin page and buy box every Solana memecoin trader already knows"; JUDGE "Judges see it on: video at 720p first", since light-on-dark text survives video compression.

## Direction C: Coin wall

Explore becomes a wall of large coin tiles sorted by momentum, each tile a 120px image, ticker, a signed 24h change in a green or red pill and a curve bar, as on pump.fun's cards, with the trades tape pinned to the right; the coin page keeps a poster-style header with the image at 160px, the price at 32px and the buy box below the chart. Browsing is visual and fast on a phone, and a launch with a good image wins attention. With five coins the wall is mostly empty space and the numbers (market cap, volume, holders) sit three taps from the tile.
Tokens: 12px, 14px, 16px, 32px price; Gaegu 700 display, Atkinson Hyperlegible, JetBrains Mono for numbers; ground #f5efe2, ink #2b2420, accent #c42f6c, up #1e7a46, down #b3261e; radius 12px tiles, 999px pills; spacing 8px step, tile 200px wide; one curve cubic-bezier(.16,1,.3,1); interactions 160ms, entrance 400ms.
Reference: uniswap.org: one large object per screen with its quote beside it, translated to the coin tile.
Fits: AUDIENCE "Device: both", the forum and X links arriving on phones; JUDGE "holders arrive from forum and X links on phones".

## Pick

Chosen: A
Why: the trader row's job, in the AUDIENCE Density reason, is "to scan many coins and trade one fast, so live numbers, a sortable dense list, the chart, the trade tape and the buy box with its quote share one screen", and only A puts all of them on one screen while keeping Home's paper and the crayon drawing, which the Brand origin line says the owner drew. It answers JUDGE "How well does this Project Submission utilize blockchain to create great UX for downstream users?" by showing the fee in ZEC in the quote before signing, and its 12px rows read at 720p.
Lost: B lost on the Brand origin line ("Only the drawing is human-made", the paper and its picks are the brand), since a dark neon market behind a paper home reads as two products, and on JUDGE "Zcash track" fit, as it looks like every perp terminal. C lost on AUDIENCE "Data on screen" items 2 and 4: tiles push market cap, volume and the quote below the fold, and with 5 coins the wall is empty.

## Contract

Signature device: pink crayon hatching marks what is shielded and nothing else, now inside a table of plain 12px numbers (the shielded badge on a coin row, the shielded share of a split bar, the hidden items of the list); the Explore table and the coin page carry it once each.
Motion: one curve cubic-bezier(.16,1,.3,1) for everything; hover and toggles 160ms, press 100ms; one entrance, the taped drawing settling from -4deg to -2deg over 700ms once in the Explore strip; data that arrives moves once: a price, market cap or change figure updates in place over 240ms and a new trade row slides in once over 400ms; sort, tab and theme switches animate nothing; loops none.
Ground: light paper #f5efe2 by default because the drawing is crayon on cream paper; the page follows the OS into a dark night-paper theme #1f1b18, because the owner asked for both themes and traders watch charts at night; the sun or moon button overrides the OS choice.
Limits: the coin page states the fee tier and venue ("Trades on Meteora DBC") and Meteora's powers after graduation next to the buy box, in the same 12px type as the numbers; "simulated" labels and the mode banner stay on every page.
Layout: nav; Explore first screen: a 64px strip with the small taped drawing, the headline and the Get my rewards shielded button, then the sortable coin table on the left with the live trades tape on the right; then pages and footer. Coin first screen: coin header row with price and signed change, then chart and trades tape on the left with the buy box and its quote on the right, then the stats row, tabs and the share card.

## Headline

Option 1: The ZEC launchpad whose holder rewards can arrive shielded.
Option 2: Coins on Meteora that pay holders in ZEC, shielded if you opt in.
Option 3: Trade ZEC-paired coins and get your share of the fee as native ZEC in your Zcash wallet.
Picked: 2
Picked by: user

Headline weight: Gaegu at 700, above the 510 default (R3.3), because Gaegu 400 strokes are about half as wide and thin out next to the crayon drawing and in a 720p video played small; Gaegu ships no weight between 400 and 700.
Why option 2 (owner's pick, 2026-10-01): it names the venue (Meteora), the payout (ZEC to holders) and the difference (shielded, by choice) in one sentence, and "if you opt in" keeps it true, since Solana ZEC is the default.
Brief hash: d2dd93dbe81fd8c6
