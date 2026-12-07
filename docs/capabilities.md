# Capability registry (the only list a public claim may be checked against)
States: designed -> built -> tested -> proven. A draft (tweet, partner quote, README line) may state a capability only when its row says `proven`.
`scripts/claims-check.sh <file>` (checks only text between `<!-- post -->` and `<!-- /post -->` when a file has them) fails a draft that matches the `blocks` pattern of any row that is not proven.
Change a row to `proven` only after its Proof has actually run; write the date and what ran.

| id | capability | state | Proof so far | blocks (regex, case-insensitive) |
|---|---|---|---|---|
| noir-pay | Pay on snarks.fun with shielded ZEC from Noir | tested | 11 tests vs a fake wallet, 2026-12-01; no real payment yet | NONE |
| noir-launch-solana-free | Launch a coin with only Noir, no Solana wallet | built | derived key matches one real signature; stability across restart, V1 to V2, reinstall, 2nd device not run | (without\|no\|don.t need) (a )?solana wallet to launch\|launch[^.\n]{0,40}(only\|just) (with )?noir |
| noir-trade-solana-free | Trade without a Solana wallet | designed | nothing built: buys deliver to the connected Solana wallet | trade[^.\n]{0,40}(without\|no)[^.\n]{0,15}solana\|(don.t\|do not) need (a )?solana wallet to trade\|no solana wallet to trade |
| noir-solana | Noir signs Solana transactions | not true | Noir cannot sign Solana (Shielded.svelte note) | solana support\|supports solana |
| noir-v1-upgrade | Seamless upgrade from Noir V1 | unknown | Noir has not confirmed signatures survive; web/public/noir-check.html (snarks.fun/noir-check.html after deploy) records the four cases | seamless[^.\n]{0,15}upgrade\|easy v1 |
| noir-creator-recovery | Creator wallet recovery with Noir | built | passphrase file only; never run across devices | creator.wallet recovery\|recover[^.\n]{0,20}creator wallet |
| private-launch | Coin and its fees are private | false | only the payment out of Noir is shielded; coin and fees are public on Solana | \banonymous\|private launch\|launch privately |
| noir-fee-sponsor | The pad covers the network fee so a Noir-only creator can claim with no SOL | built | policy and daily caps: 5 tests, 2026-12-01; no sponsor key exists yet and no real top-up has run; off by default (SPONSOR_ENABLED=1 plus a funded sponsor key file) | (pad\|we)[^.\n]{0,20}(cover\|pay)s?[^.\n]{0,20}(fee\|gas)\|no (sol\|gas) needed |
