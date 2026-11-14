# API reference

The engine serves one JSON API on `/api`. Read routes need no key. Write routes take either a wallet-signed transaction (launches) or a short signed message (shielded opt-in, receipts), never a password or a session. Every error is `{ "error": "<code>", "field": "<name>" }` with a 4xx status and never echoes what was sent. The mainnet instance answers at `https://snarks.fun/api`, the devnet instance at `https://test.snarks.fun/api`.

## Read routes

| Route | What it returns |
|---|---|
| `GET /api/coins` | The listed coins with price, market cap, 24 h volume and trades, holder count, fee tier and the split of its fee, the launch window, stage (curve or graduated) and rewards paid so far. `?all=1` includes coins outside the featured list. |
| `GET /api/coins/:mint` | One coin with the same fields, plus the live fee for the current second of its launch window and the time of the next payout. |
| `GET /api/coins/index` | The lightweight list the market page refreshes from. |
| `GET /api/coins/:mint/checks` | Six pass/fail safety checks read from the chain for one coin (no mint authority, no freeze authority, no extra token powers, creator holds at most 20%, ten biggest wallets hold at most 50%, fee setup equals the reviewed one): `allPass`, `checks[]` of `id`, `label`, `status`, `detail`, plus `notes` and `limits`. The 20% and 50% bars are the pad's own picks. The same numbers print from `bun scripts/verify-coin.ts <mint>`. |
| `GET /api/tiers` | The fee tiers: each tier's fee, the shares of Meteora, holders, team and creator, the post-graduation fee, and `launchpadSigner`, the pad's common signer present in every launch transaction. |
| `GET /api/trades` | Recent trades of a coin. |
| `GET /api/events/trades` | A server-sent event stream of trades as they land. |
| `GET /api/epochs` | Every payout round with its claims, swap and batch transaction ids. |
| `GET /api/epochs/:id` | One round. `GET /api/epochs/:id/receipt` returns a wallet's own payout line against a signed message. |
| `GET /api/treasury` | The pad's public ledger: the last and next round times, whether payouts are paused, the published fee policy, the team's running totals, and fees held for coins with no eligible holder with their release dates. |
| `GET /api/stats` | Pad-wide totals for the explore page. |
| `GET /api/pot` | The pots of the coins the board lists, added up: `accruedZats`, `holdersZats`, `teamZats`, `coins` read, `unread`, `nextPayoutAt`, `asOf`. `all=1` counts every coin. 503 when no coin could be read. |
| `GET /api/optin/status` | Whether a wallet is opted in to shielded delivery, shown only against a signed message from that wallet. |
| `GET /api/onramp` | Whether buying Solana ZEC with ZEC from a Zcash wallet is switched on (mainnet only), with the swap's minimum and maximum (zats), slippage, `assets` (`zec`: Solana ZEC into the named wallet; `sol`: native SOL into it, for a wallet that needs rent and fees such as a launch key), and `private` (the pad asks the swap service for the route that hides the origin wallet). 404 `not_available` when off. |
| `GET /api/onramp/status` | State of one buy-in (`waiting`, `seen`, `short`, `processing`, `done`, `refunded`, `failed`) for a `depositAddress`. On the private route the swap service withholds `receivedZats` and `solanaTx` even on `done`, so the engine reads both from the recipient's ZEC account on Solana against its own record of the quote (wallet, time asked, size bounds), kept about a day. They go only to a caller naming that quote's own wallet as `recipient`; any other caller gets `detailsWithheld: true`, since a deposit address alone must not reveal which Solana wallet was paid. A delivery read this way is answered from memory afterwards. After a restart or a day, the caller passes the delivering wallet as `recipient` and the quote time in ms as `since` (both together); the newest fitting transfer after `since` is read on the caller's word and never remembered. `detailsWithheld: true` also when neither the service nor Solana gave them yet, or a lookup budget is spent. A quote asked for `sol` answers with `asset: "sol"` and `receivedLamports` in place of `receivedZats`, read from the recipient's own lamport balance change; a caller-word lookup for such a quote adds `asset=sol` beside `recipient` and `since`. |
| `GET /api/offramp` | Whether sending Solana ZEC to a Zcash address is switched on, with the bridge's minimum, maximum and recommended amounts (zats), the flat withdraw fee and slippage. 404 `not_available` when off. |
| `GET /api/offramp/status` | State of one sell (`waiting`, `seen`, `short`, `processing`, `done`, `refunded`, `failed`) for a deposit address. On the private route `zcashTx` and `sentZats` are always null: the owner finds both in their own Zcash wallet. |

## Write routes

| Route | What it does |
|---|---|
| `POST /api/uploads` | Stores a coin image before launch and returns its address. A new picture is refused `503 storage_full` (retry-after 3600) when `/i` already holds `PUBLIC_IMAGES_MAX_BYTES` (default 2 GiB); a picture already stored is never refused. |
| `POST /api/coins/launch-tx` | Builds the launch transaction for a name, symbol, image, description, fee tier and first buy. The caller's wallet signs it first. |
| `POST /api/coins/launch-cosign` | Adds the coin's own key and the pad's signer to a wallet-signed launch transaction; refuses any transaction whose signer list differs from the one it built. |
| `POST /api/coins/confirm` | Records a sent launch once it is confirmed on chain. |
| `POST /api/optin/nonce` then `POST /api/optin` | Shielded delivery opt-in: a nonce, then a Zcash unified address and the wallet's signature over the nonce. The address is never returned by any route afterwards, including to its owner. |
| `POST /api/rewards/verify-memo` | Checks the memo of a shielded payout against the round it belongs to. |
| `POST /api/onramp/quote` | Buy in from a Zcash wallet: takes `amountZats`, the receiving `solanaAddress`, a transparent `refundAddress`, and an optional `asset` (`zec` by default; `sol` pays native SOL to the named wallet instead, for a wallet that needs rent and fees, and then outputs `expectedOutLamports` and `minOutLamports`). Returns the signed swap quote: the swap service's deposit address for this quote, amount in, expected and minimum out, deadline, time estimate and whether the private route was used. The quote signature is checked against the pinned signer. Errors: `bad_amount`, `bad_wallet`, `bad_refund_address`, `bad_asset`. |
| `POST /api/offramp/quote` | Sell and send to a Zcash address: takes the wallet, an amount in zats and a shielded `u1` address; returns a signed bridge quote (deposit address, amount in, expected and minimum out, fee, deadline) and an unsigned Solana transfer the wallet signs. The quote signature is checked against the pinned signer, and the pad never signs for the wallet. Errors: `bad_zcash_address`, `bad_amount`, `bad_wallet`, `insufficient_balance`. The deposit address and amount are public on Solana. |
| `POST /api/offramp/claim-quote` | Creator fees straight to a Zcash address in one signature. Body `{mint, wallet, zcashAddress, kind?, transparent?}`. The engine reads the claimable amount from the chain (never the client), checks `wallet` is the creator, and returns the signed bridge quote plus one unsigned Solana transaction (claim, then transfer to the bridge deposit address) and `claimedZats`. The `zcashAddress` must be a shielded `u1` address; a transparent `t1`/`t3` address is accepted only with `"transparent": true` and is public. Errors: `bad_zcash_address`, `bad_amount` (under 150000 zats claimable), `not_creator` (403), `unknown_mint` (404). |
| `POST /api/faucet` | Devnet only: test ZEC for trying the pad. |

## Limits

Per address: 10 launch builds a minute, 20 prepared launches counted for 3 minutes, 60 chain reads a minute, 6 buy-in quotes and 30 buy-in status reads a minute, and 10 buy-in delivery lookups on Solana a minute (past that the status still answers, with `detailsWithheld: true`). Pad-wide: 100 launch builds a minute, 3,000 chain reads an hour, 300 buy-in quotes an hour, and 600 buy-in delivery lookups an hour made on the caller's word (lookups against the pad's own quote records are not counted). A refused request gets `429` (per address) or `503 busy` (pad-wide); an unreadable chain gets `503 chain_unavailable`.

## For terminal and tooling builders

Everything needed to attribute, list and chart a launch is public: `launchpadSigner` on `/api/tiers`, the fee by second of the window on each coin, the tier menu with who gets what of each fee, and every round's payouts with transaction ids. Launch transactions follow the order Jupiter Studio documents: the wallet signs first, then the engine co-signs, so wallets show no warning.
