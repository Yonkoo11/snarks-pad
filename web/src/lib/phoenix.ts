// Phoenix perps, read-only: the public REST API at perp-api.phoenix.trade (no key, CORS open, checked 2026-12-04).
// Routes are the documented ones (docs.phoenix.trade/api): /v1/view/exchange/market/{symbol}, /v1/view/orderbook/{symbol},
// /v1/market/{symbol}/stats/latest, /v1/candles/{symbol}. Nothing here sends a transaction.
import type { Candle, Level } from './hedge'

const HOST = 'https://perp-api.phoenix.trade'
export const PHOENIX_SYMBOL = 'ZEC'

export type PhoenixMarket = {
  symbol: string; status: string; takerFee: number; makerFee: number
  maxLeverage: number; maintenance: number   // maintenance = the market's maintenance risk factor as a fraction of initial margin
  fundingIntervalSeconds: number
}
export type PhoenixStats = { mark: number; oracle: number; hourlyFunding: number; eightHourFunding: number; openInterest: number; dayVolumeUsd: number; prevDayMark: number }
export type PhoenixBook = { bids: Level[]; slot: number }

const num = (v: unknown): number => { const n = typeof v === 'number' ? v : Number.NaN; if (!Number.isFinite(n)) throw new Error('bad number from Phoenix'); return n }

async function getJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const r = await fetch(HOST + path, { signal })
  if (!r.ok) throw new Error(`Phoenix ${r.status}`)
  return r.json()
}

export function parseMarket(j: any): PhoenixMarket {
  const tiers: { maxLeverage: number }[] = Array.isArray(j?.leverageTiers) ? j.leverageTiers : []
  return {
    symbol: String(j?.symbol), status: String(j?.marketStatus), takerFee: num(j?.takerFee), makerFee: num(j?.makerFee),
    maxLeverage: Math.max(...tiers.map((t) => num(t.maxLeverage))),
    maintenance: num(j?.riskFactors?.maintenanceBps) / 1e4,
    fundingIntervalSeconds: num(j?.fundingIntervalSeconds),
  }
}

// Phoenix reports funding in PERCENT (current_funding_rate 0.00126 = 0.00126% an hour; the docs' zero-premium 8h rate is 0.01%,
// and annualized_funding_rate 11.08 = 0.0101% x 3 x 365). We hold fractions, so divide by 100. Checked 2026-12-05.
export function parseStats(j: any): PhoenixStats {
  return {
    mark: num(j?.mark_price), oracle: num(j?.oracle_price), hourlyFunding: num(j?.current_funding_rate) / 100,
    eightHourFunding: num(j?.eight_hour_funding_rate) / 100, openInterest: num(j?.open_interest), dayVolumeUsd: num(j?.day_volume_usd), prevDayMark: num(j?.prev_day_mark_price),
  }
}

export function parseBook(j: any): PhoenixBook {
  const bids: Level[] = (Array.isArray(j?.bids) ? j.bids : []).map((l: unknown) => {
    const [p, s] = l as [unknown, unknown]; return [num(p), num(s)] as const
  })
  return { bids, slot: num(j?.slot) }
}

export function parseCandles(j: any): Candle[] {
  return (Array.isArray(j) ? j : []).map((c: any) => ({ time: num(c?.time), close: num(c?.close) })).sort((a: Candle, b: Candle) => a.time - b.time)
}

export const phoenix = {
  market: (s = PHOENIX_SYMBOL, signal?: AbortSignal) => getJson(`/v1/view/exchange/market/${s}`, signal).then(parseMarket),
  stats: (s = PHOENIX_SYMBOL, signal?: AbortSignal) => getJson(`/v1/market/${s}/stats/latest`, signal).then(parseStats),
  book: (s = PHOENIX_SYMBOL, signal?: AbortSignal) => getJson(`/v1/view/orderbook/${s}`, signal).then(parseBook),
  candles: (s = PHOENIX_SYMBOL, hours = 168, signal?: AbortSignal) => getJson(`/candles?symbol=${s}&timeframe=1h&limit=${hours}`, signal).then(parseCandles),
}
