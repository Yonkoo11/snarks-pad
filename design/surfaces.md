# Surfaces: SNARKS pad web (2026-10-01, /design Phase 0)

Data source: engine API (ai/api-contract.md v2.1) at :8787 when `VITE_API=real`; otherwise the in-browser mock (web/src/lib/mock) that implements the same contract and is labelled "mock data" on screen. Reachable today = route renders in the current build (checked in web/qa/flow-check.cjs and real-flow.cjs).

| route | what it shows | real data behind it | reachable today |
|---|---|---|---|
| every route | mode banner (local / devnet / mock), pause banner | `x-pad-mode` header; GET /treasury `paused`, `epochsNeedingAttention` | yes |
| #/ Home | headline, fee line, SNARKS card (price, market cap, fee, curve bar, Trade button), coin list, hidden / not-hidden list | GET /coins, GET /treasury (`nextEpochAt`) | yes |
| #/coin/:mint | coin header, stats, buy/sell box with quote (out, minOut, feeZec), curve bar, paid-to-holders split Solana vs shielded, recent trades, opt-in card | GET /coins/:mint, POST trade-tx, POST trade-confirm | yes |
| #/launch | launch form (name, symbol, image link, description, first buy), fixed-fee statement, Meteora pause statement | POST /coins/launch-tx, POST /coins/confirm | yes |
| #/shielded | connect, paste u1, sign; status (masked address, what is pending) only after one signature (contract v2.9: whether a wallet opted in is private); opt out; hidden / not-hidden list | GET /optin/nonce, POST /optin, POST /optin/status (signed read), DELETE /optin | yes |
| #/treasury | treasury vs owed, covered, next round, every epoch with Solana sigs (explorer links) and Zcash txids, simulated swap chip, network fee | GET /treasury, GET /epochs | yes |

## Real data with no surface (defects, fix in the build)
1. `Coin.venue` and `Coin.poolId`: the coin page never says the coin trades on Meteora DBC (or DAMM v2 after graduation) and never shows the pool id. This is the Meteora judge's sponsor screen. Fix: a "Trades on" line on the coin page with venue name and short pool id.
2. `Coin.holderShareBps` on Home's list rows: only the fee shows. Acceptable (the fee column states the fee; the 60/20/20 split is on the SNARKS card); not cut.
3. Treasury `zcashNetwork` is shown as text; a mainnet txid links to an explorer, regtest txids do not (no public explorer for regtest). Correct as is.
4. Totals paid across all epochs (sum of `solanaPayouts.totalZats` and `shielded.totalZats`) are computed per coin on the coin page but not on Home. Fix: the Home first screen states rounds paid and total paid from /epochs, so the "fee reaches holders" claim carries a number on screen one.

## Not surfaced on purpose
probe/FINDINGS.md and engine/E2E-RESULT.txt (engineering evidence: README), internal planning notes (kept out of the repository), per-recipient shielded amounts (never published by design).

## Four states per screen
| screen | empty | loading | populated | error |
|---|---|---|---|---|
| Home | "No coins yet. Launch the first one." | skeleton card and 3 skeleton rows | list | "Could not load coins." with the reason |
| Coin | no trades: "No trades yet. The first buy starts the curve." | two skeleton columns | trade box + rewards | "No coin with that address." (404) or "Could not load this coin." |
| Launch | form | "Confirm in your wallet…" | new coin page | named API error in words |
| Shielded | not connected: Connect button; connected but not read: "Show my settings" (one signature) | signing | opted in: masked address + opt-out | invalid address in words (t-addr: no Orchard receiver) |
| Treasury | "No epochs yet. The first one runs at the time above." | skeleton sheet | epoch rows | "Could not load the treasury." |

## Added 2026-10-04 (owner review: "more educational than a launchpad"; Home becomes the market)
| route | what it shows | real data behind it | reachable today |
|---|---|---|---|
| #/ Explore (Home) | one-line banner (headline, small drawing, opt-in button); Closest to graduation strip (top 5 curve coins by progress); tabs New, Rising, Graduated, All; sort; search; grid or list of coin cards (image, name, ticker, market cap with USD estimate, 24h volume, bonded bar or Graduated, fee tier, Holder rewards badge, Shielded delivery badge when the coin has paid shielded, age); pages; market line (coins, graduated, 24h volume, paid to holders split) | GET /coins?sort=&stage=&q=&limit=&offset= (v2.5; a v2.4 engine returns the whole list and the web filters, sorts and pages it itself), GET /stats (v2.5; absent fields show as a dash), GET /epochs and GET /treasury for the paid split and next payout | yes, mock; v2.5 fields fall back to a dash on the v2.4 engine |
| #/how How it works | fee split (FeeSplit from GET /treasury policy), shielded delivery in three steps, hidden / not-hidden list verbatim, Meteora mechanics, payout cadence and minimums (engine/src/config.ts defaults: every 48 h, shielded every 7 days, 0.001 ZEC per holder, 0.01 ZEC per batch, 350 addresses per transaction; swap cap 0.5 ZEC while testing), the $SNARKS story, links to the Treasury and the repository placeholder | GET /treasury | yes |
| #/terms, #/privacy, #/risk | short plain pages: no custody, fees as configured, test-mode disclosure, Meteora and NEAR 1Click dependencies, no country-specific claims | none (static copy, dated) | yes |
| footer, every page | brand, one true line, Product and Legal columns, risk notice, copyright, X placeholder (no handle exists yet), independence line | none | yes |

## Added 2026-10-06 (wallet profile and wallet menu, contract v2.9)
| route | what it shows | real data behind it | reachable today |
|---|---|---|---|
| #/u/<wallet> Profile | a picture made from the address (inline SVG, no outside service), the short address with Copy, "You" or "Watch-only", View on Solscan, when the pad first saw the wallet; tabs Holdings, Launched, Trades for everyone, Rewards and Shielded delivery for the wallet's owner only (the tab strip scrolls sideways on a phone); an address that is not a wallet says so | GET /wallets/:wallet (database only), the browser's own Solana connection for the Token-2022 accounts, GET /coins/:mint/creator-fees per launched coin (when its row scrolls into view), GET /rewards/:wallet and POST /optin/status for the owner | yes |
| #/me | the connected wallet's own profile (same page, same `?tab=`); signed out it says to connect a wallet and offers the button | none | yes |
| wallet menu (header, connected) | who is connected with Copy, View my profile, Rewards, Shielded delivery, My coins (only when the wallet launched one), View on Solscan, Disconnect; no amounts; arrow keys, Home and End, Escape returns focus to the button; inside the 16 px side margins on a phone | GET /wallets/:wallet (the count of launched coins, read when the wallet connects and when the menu opens) | yes |

Profile tabs, the four states:
| tab | empty | loading | populated | error |
|---|---|---|---|---|
| Holdings | "You hold / This wallet holds no SNARKS pad coins yet." and See the coins | skeleton | one row per pad coin: amount, what it is worth in ZEC at the pool price (a dash when no price), USD estimate | "Could not read this wallet's coins from Solana." and Try again |
| Launched | "You have not launched a coin." and Launch a coin (owner); "This wallet has not launched a coin here." | skeleton | a row per coin linking to its page; creator fee waiting and the claim link when this wallet is the payee | "Could not load this wallet." and Try again; a coin whose fee could not be read says so, with Try again |
| Trades | "You have not / This wallet has not traded on SNARKS pad yet." and that only trades made through the pad's page are listed | skeleton | side, ZEC, tokens and coin, age, explorer link; the newest 50 | as Launched |
| Rewards (owner) | no payouts yet, in words | skeleton | Solana payouts per round; "Show shielded details" asks for one signature and then shows the shielded rounds, and a shielded share paid as Solana ZEC in a round whose batch could not run (shown to its owner only) | as the Shielded page's My rewards |
| Shielded delivery (owner) | not applicable | "Waiting for your wallet" | before the signature: "Show my settings"; after: On (masked address, what is waiting) or Off | the wallet's refusal in words |

Working surface: #/coin/:mint, the coin page (buy/sell box with quote, chart, trade tape, curve bar and opt-in card on one screen).
