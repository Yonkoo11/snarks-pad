// Backtest of the Rewards-tab hedge on real data: for each real Snarks payout round, a holder opens a 1x ZEC short
// <hours> before the round and closes it at the round, on Phoenix's own hourly candles.
//   node ops/hedge-backtest.cjs [hours=24]
// The payout is worth the ORACLE price (candle close); the short settles on the MARK price (candle markClose). The hedged result is the
// payout's change plus the short's P&L, so the leftover is the real perp-vs-spot basis plus costs, not zero by construction.
// Costs: taker fee on open and on close, funding at Phoenix's published zero-premium rate (0.01% per 8h, longs pay shorts, so a short is paid).
// Not modelled: slippage (the panel's quote walks the live book), the real funding path, liquidation. Public endpoints, no keys.
const PHX = 'https://perp-api.phoenix.trade', EPOCHS = 'https://snarks.fun/api/epochs'
const TAKER = 0.00035, FUND_PER_HOUR = 0.0001 / 8
const hours = Number(process.argv[2] || 24)
const j = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json() }
const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)) }
;(async () => {
  const [candles, ep] = await Promise.all([j(`${PHX}/candles?symbol=ZEC&timeframe=1h&limit=1000`), j(EPOCHS)])
  const px = new Map(candles.map((c) => [Math.floor(c.time / 3.6e6), Number(c.close)]))
  const mk = new Map(candles.map((c) => [Math.floor(c.time / 3.6e6), Number(c.markClose)]))
  const first = Math.min(...px.keys()), last = Math.max(...px.keys())
  const rows = []
  for (const e of (ep.epochs ?? ep)) {
    const t = Math.floor(Date.parse(e.at) / 3.6e6), s = t - hours
    if (s < first || t > last || !px.has(t) || !px.has(s) || !mk.has(t) || !mk.has(s)) continue
    const move = px.get(t) / px.get(s) - 1                       // what the payout's dollar value did while waiting
    const shortPnl = -(mk.get(t) / mk.get(s) - 1)                    // a 1x short on the same notional, settled on mark
    const hedged = move + shortPnl - 2 * TAKER + FUND_PER_HOUR * hours
    rows.push({ at: e.at.slice(0, 16), move, hedged })
  }
  if (rows.length < 3) throw new Error('too few rounds inside the candle window')
  const mv = rows.map((r) => r.move), hd = rows.map((r) => r.hedged)
  const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`
  for (const r of rows) console.log(r.at, 'ZEC move', pct(r.move).padStart(8), ' hedged', pct(r.hedged))
  console.log(JSON.stringify({ hours, rounds: rows.length, unhedgedStdev: +(sd(mv) * 100).toFixed(2), worstMove: pct(Math.min(...mv)), bestMove: pct(Math.max(...mv)), hedgedMean: pct(hd.reduce((a, b) => a + b, 0) / hd.length), hedgedWorst: pct(Math.min(...hd)), hedgedBest: pct(Math.max(...hd)), hedgedStdev: +(sd(hd) * 100).toFixed(3) }))
})().catch((e) => { console.error(String(e.message || e)); process.exit(1) })
