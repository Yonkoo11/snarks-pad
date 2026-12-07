// The Developers page's reference: one row per documented field, checked against live captures by devDocs.test.ts.
export const API_BASE = 'https://snarks.fun/api'
export type Field = readonly [name: string, type: string, note: string]
export interface Endpoint {
  id: string
  path: string
  /** the part of the response the field table describes, as a path of keys from the top ('' = the top object) */
  rows: string
  title: string
  about: string
  fields: readonly Field[]
  /** a trimmed real response; every key in it must be a documented field */
  example: string
}

export const ENDPOINTS: readonly Endpoint[] = [
  {
    id: 'coins', path: '/coins', rows: 'coins.0', title: 'Coins',
    about: 'Every listed coin with price, 24 hour volume, holder count, fee split and rewards paid so far. Add ?all=1 for coins outside the featured list.',
    fields: [
      ['mint', 'string', 'The coin\'s Solana mint address. Use it as the id everywhere.'],
      ['name', 'string', 'Fixed at launch.'], ['symbol', 'string', 'Fixed at launch.'],
      ['imageUrl', 'string', 'Fixed at launch.'], ['description', 'string', 'Set by the creator at launch.'],
      ['socials', 'object', 'Links the creator added. Often empty.'],
      ['creator', 'string', 'Wallet that launched the coin.'], ['creatorWallet', 'string', 'Wallet that receives the creator share of fees.'],
      ['createdAt', 'ISO time', 'Launch time.'], ['graduatedAt', 'ISO time | null', 'null while the coin is still on the curve.'],
      ['feeBps', 'number', 'Trading fee on the curve, in basis points (100 = 1%).'],
      ['postGraduationFeeBps', 'number', 'Fee after the coin moves to its pool.'],
      ['holderShareBps', 'number', 'Share of each fee that goes to holders, in basis points of the whole fee.'],
      ['teamShareBps', 'number', 'Share that goes to the pad\'s team vault.'],
      ['creatorShareBps', 'number', 'Share that goes to the creator.'],
      ['claimedShareBps', 'number', 'Share the pad claims and then splits between holders and team.'],
      ['stage', 'string', '"curve" or "graduated".'], ['venue', 'string', 'Where it trades, for example "meteora-dbc".'],
      ['poolId', 'string', 'The pool\'s address.'],
      ['launchWindow', 'object', 'The opening seconds when the fee starts high and falls: cliffBps, endBps, periods, periodSeconds, startsAt, endsAt.'],
      ['curveProgress', 'number', '0 to 1: how far the coin is toward graduating.'],
      ['priceZec', 'string', 'Price of one coin in ZEC, as a decimal string.'],
      ['marketCapZec', 'string', 'Market cap in zats of ZEC, as a string.'],
      ['volume24hZats', 'string', '24 hour volume in zats, as a string.'],
      ['trades24h', 'number', 'Trades in the last 24 hours.'],
      ['priceChange24hBps', 'number', 'Price change over 24 hours in basis points. Can be negative.'],
      ['holders', 'number', 'Wallets holding the coin.'],
      ['rewards', 'object', 'paidSolanaZec and paidShieldedZec (zats, strings) and epochs (rounds that paid this coin).'],
    ],
    example: '{\n  "coins": [{\n    "mint": "4Cy4bgbi6YrQ8fFR1GNcJzGS9oMu5DAbx4KgzyupUZ2X",\n    "name": "Snarks Cash Test",\n    "symbol": "CASHTEST",\n    "feeBps": 1000,\n    "stage": "curve",\n    "venue": "meteora-dbc",\n    "curveProgress": 0.0033750015033750017,\n    "priceZec": "0.503380940772",\n    "volume24hZats": "16199999",\n    "trades24h": 1,\n    "holders": 2,\n    "rewards": { "paidSolanaZec": "0", "paidShieldedZec": "0", "epochs": 0 }\n  }],\n  "total": 41\n}',
  },
  {
    id: 'coins-index', path: '/coins/index', rows: 'coins.0', title: 'Coin index',
    about: 'The light list: just enough to draw a row. Poll this when you do not need fees or rewards.',
    fields: [['mint', 'string', 'Solana mint address.'], ['name', 'string', 'Coin name.'], ['symbol', 'string', 'Ticker.'], ['imageUrl', 'string', 'Picture address.'], ['priceZec', 'string', 'Price in ZEC, decimal string.']],
    example: '{\n  "coins": [{\n    "mint": "4Cy4bgbi6YrQ8fFR1GNcJzGS9oMu5DAbx4KgzyupUZ2X",\n    "name": "Snarks Cash Test",\n    "symbol": "CASHTEST",\n    "priceZec": "0.503380940772"\n  }]\n}',
  },
  {
    id: 'tiers', path: '/tiers', rows: 'tiers.0', title: 'Fee tiers',
    about: 'The fee menu a creator picks from, who gets what of each fee, and launchpadSigner: the pad\'s signer, present in every launch transaction, so a terminal can tell a pad coin from any other.',
    fields: [
      ['feeBps', 'number', 'Trading fee in basis points.'], ['available', 'boolean', 'Whether a creator can pick it on this network.'],
      ['postGraduationFeeBps', 'number', 'Fee after graduation.'], ['roundTripCostBps', 'number', 'Cost of a buy then a sell, in basis points.'],
      ['meteoraShareBps', 'number', 'Meteora\'s share of the fee.'], ['creatorShareBps', 'number', 'Creator\'s share.'],
      ['holderShareBps', 'number', 'Holders\' share.'], ['teamShareBps', 'number', 'Team\'s share.'],
      ['claimedShareBps', 'number', 'The part the pad claims, then splits between holders and team.'],
      ['launchWindow', 'object', 'cliffBps, endBps, periods, periodSeconds, durationSeconds, feeByPeriodBps (the fee second by second), firstSwapAtEndFee.'],
      ['migrationThresholdZats', 'string', 'Curve size at which a coin graduates, in zats.'],
      ['liquidity', 'object', 'partnerLockedPct, creatorLockedPct, unlockedPct.'],
    ],
    example: '{\n  "tiers": [{\n    "feeBps": 100,\n    "available": true,\n    "roundTripCostBps": 199,\n    "meteoraShareBps": 2000,\n    "creatorShareBps": 2000,\n    "holderShareBps": 2501,\n    "teamShareBps": 3499,\n    "claimedShareBps": 6000,\n    "migrationThresholdZats": "666666666"\n  }],\n  "quoteMint": "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS",\n  "launchpadSigner": "GQgxCQnzCJQKYP8m5FyyGDVe33ysBmJWvghoVFBFDfmX"\n}',
  },
  {
    id: 'stats', path: '/stats', rows: '', title: 'Stats',
    about: 'Pad-wide totals.',
    fields: [
      ['coins', 'number', 'Coins launched.'], ['graduated', 'number', 'Coins that reached their pool.'],
      ['volume24hZats', 'string', '24 hour volume across all coins, in zats.'],
      ['paidSolanaZats', 'string', 'Paid to holders as Solana ZEC, all rounds.'],
      ['paidShieldedZats', 'string', 'Paid to holders as native shielded ZEC, all rounds.'],
      ['optIns', 'number', 'Wallets opted in to shielded delivery.'],
    ],
    example: '{\n  "coins": 41,\n  "graduated": 2,\n  "volume24hZats": "474308217",\n  "paidSolanaZats": "386977084",\n  "paidShieldedZats": "48198208",\n  "optIns": 40\n}',
  },
  {
    id: 'treasury', path: '/treasury', rows: '', title: 'Payouts ledger',
    about: 'The public ledger behind the Payouts page: when rounds run, whether they are paused, the fee policy, and the team\'s running totals.',
    fields: [
      ['treasuryZats', 'string', 'ZEC the pad holds for payouts now, in zats.'], ['owedZats', 'string', 'Owed to holders and not yet paid.'],
      ['covered', 'boolean', 'Whether the treasury covers what is owed.'],
      ['orphanedZats', 'string', 'Fees held for coins with no eligible holder.'], ['orphaned', 'array', 'Those coins, with their release dates.'],
      ['lastEpochAt', 'ISO time', 'When the last round ran.'],
      ['nextEpochAt', 'ISO time', 'The scheduler\'s next planned time. Can lag behind lastEpochAt: read lastEpochAt and cadence instead.'],
      ['lastRunAt', 'ISO time', 'When the keeper last checked.'], ['lastRunFoundNothing', 'boolean', 'The last check had nothing to pay.'],
      ['cadence', 'object', 'roundEveryMs (Solana payouts) and shieldedEveryMs (native shielded batches).'],
      ['zcashNetwork', 'string', '"main" or the test network name.'], ['paused', 'boolean', 'true while payouts are paused.'],
      ['epochsNeedingAttention', 'number', 'Rounds that did not finish cleanly.'], ['faucet', 'object | null', 'Test networks only.'],
      ['policy', 'object', 'The published split, in basis points: holdersShareOfFeeBps, holdersShareOfClaimedBps, teamShareOfClaimedBps, meteoraShareOfFeeBps.'],
      ['team', 'object', 'The team wallet and its totals in zats: wallet, grossZats, deliveryCostZats, nativeZats, heldInKeeperZats, sweptZats.'],
    ],
    example: '{\n  "treasuryZats": "0",\n  "owedZats": "0",\n  "covered": true,\n  "lastEpochAt": "2026-11-16T18:37:23.222Z",\n  "cadence": { "roundEveryMs": 86400000, "shieldedEveryMs": 604800000 },\n  "zcashNetwork": "main",\n  "paused": false,\n  "policy": {\n    "holdersShareOfFeeBps": 2500,\n    "holdersShareOfClaimedBps": 3125,\n    "teamShareOfClaimedBps": 6875,\n    "meteoraShareOfFeeBps": 2000\n  }\n}',
  },
  {
    id: 'epochs', path: '/epochs', rows: 'epochs.0', title: 'Payout rounds',
    about: 'Every round, with the transaction ids that prove it. This is the endpoint to verify a payout against.',
    fields: [
      ['id', 'string', 'Round id. GET /epochs/:id returns one round.'], ['at', 'ISO time', 'When it ran.'],
      ['coinMints', 'array', 'Coins whose fees the round claimed.'],
      ['harvestedZats', 'string', 'Fees collected, in zats.'], ['claimedZats', 'string', 'Fees claimed into the vault.'],
      ['solanaPayouts', 'object', 'count, totalZats and sigs: Solana transaction signatures of the payouts.'],
      ['shielded', 'object', 'count, totalZats, zcashTxids (native Zcash transactions) and swap { provider, ref }.'],
      ['feeZats', 'string', 'The fee taken by the round.'], ['deliveryCostZats', 'string', 'What delivery cost.'],
      ['teamNetZats', 'string', 'The team\'s share after delivery cost.'],
      ['split', 'object', 'holdersZats, teamZats, deliveryCostZats, teamNetZats, holderShortfallZats.'],
      ['status', 'string', '"ok" when the round finished cleanly.'],
      ['snapshot', 'object', 'sha256 of the holder snapshot the round paid from, memoSig, and url to download it.'],
    ],
    example: '{\n  "epochs": [{\n    "id": "epoch-1794854243222",\n    "at": "2026-11-16T18:37:23.222Z",\n    "claimedZats": "0",\n    "solanaPayouts": {\n      "count": 22,\n      "totalZats": "4824098",\n      "sigs": ["cy5Q327XjjLxvTtZiqnCsphj9pm7RZPZgyfPtHKLQ6PGy5GCQuZV..."]\n    },\n    "shielded": { "count": 0, "totalZats": "0", "zcashTxids": [] },\n    "status": "ok",\n    "snapshot": { "sha256": "fa36d72b...", "url": "/api/epochs/epoch-1794854243222/snapshot" }\n  }]\n}',
  },
]
