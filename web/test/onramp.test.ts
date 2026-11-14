import { beforeEach, describe, expect, test } from 'bun:test'
import { amountProblem, feePercent, isFinal, loadDeposit, looksLikeRefundAddress, onrampErrorText, parseZats, saveDeposit, STATE_TEXT, clearDeposit, quoteAskedAt, type OnrampQuote, type OnrampState } from '../src/lib/onramp'
const ApiError = class extends Error { constructor(public status: number, public code: string) { super(code) } }

const info = { minZats: '150000', maxZats: '1000000000', slippageBps: 100 }
const quote: OnrampQuote = { depositAddress: 't1JW4xYAFX4tbXwqJvt4qjdH2QQuMt9G7xp', amountInZats: '1000000', expectedOutZats: '977547', minOutZats: '967547', feeZats: '22453', mint: 'M', deadline: '2026-10-27T23:59:48.000Z', timeEstimateSeconds: 452 }
const NOW = Date.parse('2026-10-25T00:00:00Z')

describe('parseZats', () => {
  test.each([['0.01', 1_000_000n], ['1', 100_000_000n], ['0.00000001', 1n], [' 2.5 ', 250_000_000n]])('%s', (t, z) => expect(parseZats(t)).toBe(z))
  test.each(['', 'abc', '1.', '.5', '-1', '1e3', '0.123456789', '1,5'])('rejects %j', (t) => expect(parseZats(t)).toBeNull())
})

describe('amountProblem', () => {
  test('empty is no problem yet; in range is none', () => { expect(amountProblem('', info)).toBeNull(); expect(amountProblem('0.01', info)).toBeNull() })
  test('below the least, above the most, and not a number each say so', () => {
    expect(amountProblem('0.001', info)).toContain('0.0015')
    expect(amountProblem('11', info)).toContain('10')
    expect(amountProblem('x', info)).toContain('number')
  })
})

test('quoteAskedAt is one hour before the deadline (the engine quote validity), so the delivery search starts at or before the ask', () => {
  expect(quoteAskedAt(quote)).toBe(Date.parse('2026-10-27T22:59:48.000Z'))
})

test('feePercent: the flat fee is 4.5% of 0.005 ZEC and 0.2% of 0.1 ZEC', () => {
  expect(feePercent({ amountInZats: '500000', feeZats: '22432' })).toBe('4.5%')
  expect(feePercent({ amountInZats: '10000000', feeZats: '22432' })).toBe('0.2%')
  expect(feePercent({ amountInZats: '0', feeZats: '0' })).toBe('0%')
})

test('refund address shape: t1 and t3 only', () => {
  expect(looksLikeRefundAddress('t1asbZ2aQhQHAtxBG26wEWpPbHNNccx2pS6')).toBe(true)
  for (const v of ['u1' + 'a'.repeat(33), 't1short', '']) expect(looksLikeRefundAddress(v)).toBe(false)
})

test('every state has a line, and only done, refunded and failed are final', () => {
  const states: OnrampState[] = ['waiting', 'seen', 'short', 'processing', 'done', 'refunded', 'failed']
  expect(states.every((s) => STATE_TEXT[s].length > 10)).toBe(true)
  expect(states.filter(isFinal)).toEqual(['done', 'refunded', 'failed'])
  expect(Object.values(STATE_TEXT).join(' ').toLowerCase()).not.toContain('anonymous')
})

test('error text: the engine codes get their own words, anything else gets the fallback', () => {
  expect(onrampErrorText(new ApiError(400, 'bad_refund_address'))).toContain('t1 or t3')
  expect(onrampErrorText(new ApiError(502, 'swap_service_unavailable'))).toContain('Jupiter')
  expect(onrampErrorText(new ApiError(0, 'unreachable'))).toContain('Try again')
  expect(onrampErrorText(new Error('x'))).toContain('Could not reach')
})

describe('resume from saved', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    ;(globalThis as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  })
  test('the same wallet before the deadline gets its deposit back', () => {
    saveDeposit({ wallet: 'W', quote, refundAddress: 'r' })
    expect(loadDeposit('W', NOW)?.quote.depositAddress).toBe(quote.depositAddress)
  })
  test('another wallet, a past deadline, a bad address, junk, and a cleared save all give null', () => {
    saveDeposit({ wallet: 'W', quote, refundAddress: 'r' })
    expect(loadDeposit('OTHER', NOW)).toBeNull()
    expect(loadDeposit('W', Date.parse('2026-10-28T00:00:00Z'))).toBeNull()
    store.set('snarks.onramp.v2.W', JSON.stringify({ wallet: 'W', quote: { ...quote, depositAddress: '<script>' } }))
    expect(loadDeposit('W', NOW)).toBeNull()
    store.set('snarks.onramp.v2.W', '{not json')
    expect(loadDeposit('W', NOW)).toBeNull()
    saveDeposit({ wallet: 'W', quote, refundAddress: 'r' }); clearDeposit('W')
    expect(loadDeposit('W', NOW)).toBeNull()
  })
})
