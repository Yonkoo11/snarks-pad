import { describe, expect, test } from 'bun:test'
import { STALE_ROUND_MS, nextPayout } from './format'

describe('the next payout line', () => {
  const now = Date.parse('2026-11-22T14:00:00Z')
  test('a time in the future counts down', () => {
    expect(nextPayout('2026-11-22T16:00:00Z', now)).toBe('Next payout in 2h 00m 00s')
  })
  test('a time just past is running now; a time long past is not announced, never due', () => {
    expect(nextPayout(new Date(now - 60_000).toISOString(), now)).toBe('Payout running now')
    expect(nextPayout(new Date(now - STALE_ROUND_MS - 1000).toISOString(), now)).toBe('Next payout not announced')
    expect(nextPayout('2026-11-07T22:37:06.493Z', now)).toBe('Next payout not announced')
  })
  test('no time is none scheduled', () => {
    expect(nextPayout(null, now)).toBe('No payout scheduled yet')
  })
})
