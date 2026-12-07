import { expect, test } from 'bun:test'
import { walkBook, quoteShort, liquidationMove, windowMoves, moveStats, shortPnl, type Level } from './hedge'

// Real shape, captured from perp-api.phoenix.trade/v1/view/orderbook/ZEC on 2026-12-04 (price, size in ZEC), best bid first.
const bids: Level[] = [[900.01, 1.22], [899.82, 4.56], [899.63, 24.79], [899.44, 28.9], [888.95, 1.22]]

test('a small sell fills at the best bid', () => {
  const f = walkBook(bids, 1)
  expect(f.filled).toBe(1); expect(f.unfilled).toBe(0); expect(f.avgPx).toBe(900.01); expect(f.worstPx).toBe(900.01)
})

test('a sell walks down the book and averages the prices it hit', () => {
  const f = walkBook(bids, 3)
  expect(f.notional).toBeCloseTo(1.22 * 900.01 + 1.78 * 899.82, 9)
  expect(f.avgPx).toBeCloseTo(f.notional / 3, 9)
  expect(f.worstPx).toBe(899.82)
})

test('an order bigger than the book reports what it could not fill', () => {
  const f = walkBook(bids, 100)
  expect(f.filled).toBeCloseTo(1.22 + 4.56 + 24.79 + 28.9 + 1.22, 9)
  expect(f.unfilled).toBeCloseTo(100 - f.filled, 9)
})

test('bad sizes and bad levels fill nothing, never NaN', () => {
  for (const s of [0, -1, NaN, Infinity]) expect(walkBook(bids, s).filled).toBe(0)
  expect(walkBook([[0, 5], [900, 0], [-1, 2]], 1).filled).toBe(0)
  expect(walkBook([], 1).unfilled).toBe(1)
})

test('property: filled + unfilled = size, average price stays within the book, for any size', () => {
  for (let i = 0; i < 200; i++) {
    const size = Math.random() * 120 + 0.01
    const f = walkBook(bids, size)
    expect(f.filled + f.unfilled).toBeCloseTo(size, 9)
    if (f.filled > 0) { expect(f.avgPx).toBeLessThanOrEqual(900.01 + 1e-9); expect(f.avgPx).toBeGreaterThanOrEqual(888.95 - 1e-9) }
  }
})

test('quote: fee is the taker fee on notional, funding carry is positive when longs pay', () => {
  const q = quoteShort({ bids, size: 1, mark: 900.5, takerFee: 0.00035, hourlyFunding: 0.001 })
  expect(q.feeUsd).toBeCloseTo(900.01 * 0.00035, 9)
  expect(q.slippageUsd).toBeCloseTo(900.5 - 900.01, 9)
  expect(q.carryPerDayUsd).toBeCloseTo(900.01 * 0.001 * 24, 9)
  expect(quoteShort({ bids, size: 1, mark: 900.5, takerFee: 0.00035, hourlyFunding: -0.001 }).carryPerDayUsd).toBeLessThan(0)
})

test('liquidation: 1x is +33.3%, 2x +20%, 3x +14.3% with a 50% maintenance factor; more leverage is always closer', () => {
  expect(liquidationMove(1, 0.5)).toBeCloseTo(1 / 3, 9)
  expect(liquidationMove(2, 0.5)).toBeCloseTo(0.2, 9)
  expect(liquidationMove(3, 0.5)).toBeCloseTo(1 / 7, 9)
  for (let l = 1; l < 10; l++) expect(liquidationMove(l + 1, 0.5)).toBeLessThan(liquidationMove(l, 0.5))
  expect(Number.isNaN(liquidationMove(0, 0.5))).toBe(true)
})

test('liquidation: at the computed price the equity equals the maintenance margin', () => {
  for (const [L, m] of [[1, 0.5], [2, 0.5], [3, 0.25], [10, 0.5]] as const) {
    const r = 1 + liquidationMove(L, m)
    expect(1 / L - (r - 1)).toBeCloseTo((m * r) / L, 9)
  }
})

test('window moves: n-hour change over every rolling window', () => {
  const c = [100, 110, 99, 120].map((close, i) => ({ time: i, close }))
  expect(windowMoves(c, 1).map((x) => +x.toFixed(4))).toEqual([0.1, -0.1, 0.2121])
  expect(windowMoves(c, 3).length).toBe(1); expect(windowMoves(c, 3)[0]).toBeCloseTo(0.2, 9)
  expect(windowMoves(c, 9)).toEqual([])
})

test('stats: worst, median, best and the largest swing', () => {
  expect(moveStats([])).toBeNull()
  const s = moveStats([0.1, -0.2, 0.05, 0.3])!
  expect(s.worst).toBe(-0.2); expect(s.best).toBe(0.3); expect(s.median).toBeCloseTo(0.075, 9); expect(s.swing).toBe(0.3); expect(s.n).toBe(4)
})

test('a short gains when the price falls and loses when it rises', () => {
  expect(shortPnl(2, 900, 800)).toBe(200)
  expect(shortPnl(2, 900, 1000)).toBe(-200)
})
