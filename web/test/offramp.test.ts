import { describe, expect, test, beforeEach } from 'bun:test'
import { costLine, loadSell, clearSell, saveSell, looksLikeUnifiedAddress, offrampErrorText, SELL_STATE_TEXT } from '../src/lib/offramp'

const store = new Map<string, string>()
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
const W = '9KzyvgydD7mJACY1QKALd6gdapnJ2WmMzCQMFrETsssj'
const DEP = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
beforeEach(() => store.clear())

describe('offramp helpers', () => {
  test('rejects t-addresses, short and padded values', () => {
    expect(looksLikeUnifiedAddress('t1P7WGGmc51ebY5Mka1Bd53ufu8YLyQf4JE')).toBe(false)
    expect(looksLikeUnifiedAddress('u1abc')).toBe(false)
    expect(looksLikeUnifiedAddress('u1' + 'a'.repeat(100))).toBe(true)
    expect(looksLikeUnifiedAddress('  u1' + 'a'.repeat(100) + ' ')).toBe(true)
    expect(looksLikeUnifiedAddress('u1' + 'a'.repeat(99) + 'b0'.slice(1) + 'i')).toBe(false) // i not in alphabet
  })
  test('error text by code, unknown falls back, no code means unreachable', () => {
    expect(offrampErrorText({ code: 'bad_zcash_address' })).toContain('u1')
    expect(offrampErrorText({ code: 'weird' })).toContain('usable quote')
    expect(offrampErrorText(new Error('x'))).toContain('Could not reach')
  })
  test('every state has a line, and none says anonymous', () => {
    for (const t of Object.values(SELL_STATE_TEXT)) { expect(t.length).toBeGreaterThan(10); expect(t.toLowerCase()).not.toContain('anonym') }
  })
  test('cost line names both amounts', () => {
    const l = costLine({ amountInZats: '1000000', expectedOutZats: '968000', minOutZats: '958000' })
    expect(l).toContain('You send 0.01 Solana ZEC')
    expect(l).toContain('about 0.00968 ZEC')
  })
})

describe('saved sell', () => {
  const s = { wallet: W, depositAddress: DEP, amountInZats: '1000000', expectedOutZats: '968000', deadline: '2026-11-07T00:00:00Z' }
  test('round trip and clear', () => {
    saveSell(s); expect(loadSell(W)).toEqual(s)
    clearSell(W); expect(loadSell(W)).toBeNull()
  })
  test('another wallet sees nothing', () => { saveSell(s); expect(loadSell('So11111111111111111111111111111111111111112')).toBeNull() })
  test('tampered deposit or amount is dropped', () => {
    store.set(`snarks.offramp.v1.${W}`, JSON.stringify({ ...s, depositAddress: 'not an address!' })); expect(loadSell(W)).toBeNull()
    store.set(`snarks.offramp.v1.${W}`, JSON.stringify({ ...s, amountInZats: '1e6' })); expect(loadSell(W)).toBeNull()
    store.set(`snarks.offramp.v1.${W}`, '{broken'); expect(loadSell(W)).toBeNull()
  })
})
