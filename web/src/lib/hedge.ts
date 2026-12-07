// Pricing a ZEC hedge on Phoenix perps. Pure functions, no network: the numbers come in from lib/phoenix.ts.
// Sign convention (Phoenix docs, margin-and-risk/funding-rate): positive funding means longs pay shorts, so a short is paid.

export type Level = readonly [price: number, size: number]

export type Fill = { filled: number; unfilled: number; avgPx: number; worstPx: number; notional: number }

const EMPTY: Fill = { filled: 0, unfilled: 0, avgPx: 0, worstPx: 0, notional: 0 }

// Sell `size` ZEC into the bid side, best price first. `bids` must be sorted high to low (Phoenix returns them that way).
export function walkBook(bids: readonly Level[], size: number): Fill {
  if (!Number.isFinite(size) || size <= 0) return EMPTY
  let left = size, notional = 0, worstPx = 0
  for (const [price, qty] of bids) {
    if (left <= 0) break
    if (!(price > 0) || !(qty > 0)) continue
    const take = Math.min(left, qty)
    notional += take * price
    worstPx = price
    left -= take
  }
  const filled = size - left
  return filled > 0 ? { filled, unfilled: left, avgPx: notional / filled, worstPx, notional } : { ...EMPTY, unfilled: size }
}

export type ShortQuote = {
  fill: Fill
  feeUsd: number          // taker fee on the filled notional
  slippageUsd: number     // what the book costs against the mark price
  slippageBps: number
  carryPerDayUsd: number  // funding at the current hourly rate; positive = the short receives, negative = pays
  carryPerDayPct: number
}

export function quoteShort(p: { bids: readonly Level[]; size: number; mark: number; takerFee: number; hourlyFunding: number }): ShortQuote {
  const fill = walkBook(p.bids, p.size)
  const slippageUsd = fill.filled * p.mark - fill.notional
  const base = fill.filled * p.mark
  const carryPerDayUsd = fill.notional * p.hourlyFunding * 24
  return {
    fill,
    feeUsd: fill.notional * p.takerFee,
    slippageUsd,
    slippageBps: base > 0 ? (slippageUsd / base) * 1e4 : 0,
    carryPerDayUsd,
    carryPerDayPct: fill.notional > 0 ? carryPerDayUsd / fill.notional : 0,
  }
}

// How far the mark must rise before a fully collateralised short at `leverage` is liquidatable.
// Collateral is notional/leverage; Phoenix liquidates when equity falls below maintenance margin, which this takes as
// `maintenance` (0.5 for ZEC, the market's "maintenance" risk factor of 50) times the initial margin. Funding and fees are ignored.
// Solving 1/L - (r - 1) = maintenance * r / L gives r = (L + 1) / (L + maintenance).
export function liquidationMove(leverage: number, maintenance: number): number {
  if (!(leverage > 0) || !(maintenance >= 0)) return NaN
  return (leverage + 1) / (leverage + maintenance) - 1
}

export type Candle = { time: number; close: number }

// Price moves over every rolling window of `hours` one-hour candles, as fractions (0.05 = up 5%).
export function windowMoves(candles: readonly Candle[], hours: number): number[] {
  const out: number[] = []
  for (let i = 0; i + hours < candles.length; i++) {
    const a = candles[i].close, b = candles[i + hours].close
    if (a > 0 && Number.isFinite(b)) out.push(b / a - 1)
  }
  return out
}

export type MoveStats = { n: number; worst: number; median: number; best: number; swing: number }

// `swing` is the largest absolute move: the size of the surprise a hedge would have removed.
export function moveStats(moves: readonly number[]): MoveStats | null {
  if (moves.length === 0) return null
  const s = [...moves].sort((x, y) => x - y)
  const mid = s.length >> 1
  const median = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
  return { n: s.length, worst: s[0], median, best: s[s.length - 1], swing: Math.max(Math.abs(s[0]), Math.abs(s[s.length - 1])) }
}

// What a short held the whole window earns on the price move alone, in USD, for `size` ZEC entered at `entryPx`.
export function shortPnl(size: number, entryPx: number, exitPx: number): number {
  return size * (entryPx - exitPx)
}
