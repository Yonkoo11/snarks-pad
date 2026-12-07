import { expect, test } from 'bun:test'
import { parseStats } from './phoenix'

// Real response from perp-api.phoenix.trade/v1/market/ZEC/stats/latest, 2026-12-05.
const live = { mark_price: 760.57, oracle_price: 760.7, prev_day_mark_price: 901.49, open_interest: 1617.82, day_volume_usd: 3474550.63, current_funding_rate: 0.00126432222617, eight_hour_funding_rate: 0.0101145778093, annualized_funding_rate: 11.0754627012 }

test('funding arrives in percent and is held as a fraction: 8 hourly rates equal the 8h rate, and a year of them equals the annualized figure', () => {
  const s = parseStats(live)
  expect(s.hourlyFunding * 8).toBeCloseTo(s.eightHourFunding, 6)
  expect(s.eightHourFunding * 3 * 365).toBeCloseTo(live.annualized_funding_rate / 100, 4)
  expect(s.hourlyFunding * 24).toBeLessThan(0.001) // under 0.1% a day, not the 3% a day a missed /100 would show
})
