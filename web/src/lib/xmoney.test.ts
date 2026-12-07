import { describe, expect, test, beforeEach } from 'bun:test'
import { looksLikeXHandle, normalizeHandle, handlesMatch, usdc, xmoneyErrorText, claimLine, saveXmoney, loadXmoney, clearXmoney, XMONEY_STATE_TEXT, US_ONLY_TEXT, type SavedXmoney } from './xmoney'

describe('x handle', () => {
  test('accepts 1 to 15 word characters with or without @', () => {
    for (const h of ['a', '@soligxbt', 'Snarks_Pad', '@' + 'x'.repeat(15), ' @ok ']) expect(looksLikeXHandle(h)).toBe(true)
    for (const h of ['', '@', '@@a', 'a b', 'x'.repeat(16), 'na-me', 'ünïcode', '@a.b']) expect(looksLikeXHandle(h)).toBe(false)
  })
  test('normalizes and matches case-insensitively', () => {
    expect(normalizeHandle(' @SoliGxbt ')).toBe('SoliGxbt')
    expect(handlesMatch('@soligxbt', 'SOLIGXBT ')).toBe(true)
    expect(handlesMatch('soligxbt', 'soligxbt1')).toBe(false)
  })
})

describe('copy', () => {
  test('usdc formats base units', () => {
    expect(usdc('9580167')).toBe('9.58')
    expect(usdc('1445759', 6)).toBe('1.445759')
    expect(usdc('5000000', 0)).toBe('5')
    expect(usdc('12')).toBe('0.00')
  })
  test('error text covers every engine and send code and never says anonymous', () => {
    const codes = ['bad_handle', 'bad_amount', 'bad_base_address', 'not_creator', 'nothing_to_claim', 'insufficient_usdc', 'insufficient_gas', 'not_a_peer_deposit', 'pending', 'reverted', 'bad_tx', 'no_key', 'order_not_found', 'active_intent_blocks_withdrawal', 'nothing_to_withdraw', 'order_not_active', 'rate_limited', 'busy', 'not_available', 'base_unavailable', 'peer_unavailable', 'chain_unavailable', 'swap_service_unavailable']
    const seen = new Set<string>()
    for (const code of codes) {
      const t = xmoneyErrorText({ code })
      expect(t.length).toBeGreaterThan(10)
      expect(t).not.toMatch(/anonymous/i)
      seen.add(t)
    }
    expect(seen.size).toBe(codes.length)
    expect(xmoneyErrorText({ code: 'something_else' })).toContain('something_else')
    expect(xmoneyErrorText(new TypeError('fetch failed'))).toContain('Could not reach')
    expect(xmoneyErrorText({ code: 'unreachable' })).toContain('Could not reach')
  })
  test('state text and the US notice say what is hidden and what is not, never anonymous', () => {
    for (const t of [...Object.values(XMONEY_STATE_TEXT), US_ONLY_TEXT]) expect(t).not.toMatch(/anonymous/i)
    expect(US_ONLY_TEXT).toContain('U.S.')
  })
  test('claim line names the USDC, the gas leg and the handle', () => {
    const leg = { depositAddress: 'x', amountInZats: '1000000', expectedOut: '9580167', minOut: '9484365', decimals: 6, amountInUsd: '9.6', amountOutUsd: '9.58', deadline: '', timeEstimateSeconds: 135 }
    const q = { txBase64: 'AA==', kind: 'curve' as const, claimedZats: '1050000', handle: 'soligxbt', baseAddress: '0x' + '1'.repeat(40), legs: [{ ...leg, leg: 'usdc' as const }, { ...leg, leg: 'eth' as const, expectedOut: '233000000000000', minOut: '230000000000000', decimals: 18 }] }
    const line = claimLine(q)
    expect(line).toContain('about 9.58 USDC (at least 9.48)')
    expect(line).toContain('ETH for the Base network fee')
    expect(line).toContain('@soligxbt')
    expect(claimLine({ ...q, legs: [q.legs[0]] })).not.toContain('ETH')
  })
})

describe('saved claim', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    }
  })
  const good: SavedXmoney = {
    wallet: 'EBnvVL1111111111111111111111111111111qKh4', baseAddress: '0x3a23C13DC5F81C67Ecad03a16e464F896B1ca451', handle: 'soligxbt',
    usdcDeposit: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', ethDeposit: null, claimedZats: '1050000', expectedUsdc: '9580167',
    txHash: null, depositId: null, at: 1,
  }
  test('round trip, then with the Base hash and deposit id', () => {
    saveXmoney(good)
    expect(loadXmoney(good.wallet)).toEqual(good)
    const later = { ...good, txHash: '0x' + 'a'.repeat(64), depositId: '42', ethDeposit: good.usdcDeposit }
    saveXmoney(later)
    expect(loadXmoney(good.wallet)).toEqual(later)
    clearXmoney(good.wallet)
    expect(loadXmoney(good.wallet)).toBeNull()
  })
  test('the handle can be re-saved before the listing (the page offers it until the first Base hash exists)', () => {
    saveXmoney(good)
    const changed = { ...good, handle: normalizeHandle('@New_Payee') }
    saveXmoney(changed)
    expect(loadXmoney(good.wallet)?.handle).toBe('New_Payee')
  })
  test('another wallet, a bad shape or a non-hex hash loads nothing', () => {
    saveXmoney(good)
    expect(loadXmoney('other')).toBeNull()
    for (const bad of [
      { ...good, baseAddress: '0x12' }, { ...good, handle: 'a b' }, { ...good, usdcDeposit: 'not-base58!' }, { ...good, ethDeposit: 'x' },
      { ...good, claimedZats: '1.5' }, { ...good, expectedUsdc: 'abc' }, { ...good, txHash: '0xzz' }, { ...good, at: 'now' as unknown as number },
    ]) {
      store.set(`snarks.xmoney.v1.${good.wallet}`, JSON.stringify(bad))
      expect(loadXmoney(good.wallet)).toBeNull()
    }
    store.set(`snarks.xmoney.v1.${good.wallet}`, '{not json')
    expect(loadXmoney(good.wallet)).toBeNull()
  })
})
