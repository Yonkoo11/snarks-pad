import { describe, expect, test } from 'bun:test'

// api.ts reads location.href when it loads; bun test has no window, so give it one before the import
;(globalThis as { location?: unknown }).location ??= { href: 'http://localhost/' }
const { tradeErrorText, isShortOfFunds } = await import('./api')

describe('trade error text', () => {
  test('Phantom\'s -32603 "Unexpected error" is named as the wallet\'s own failure, and does not blame the balance', () => {
    const t = tradeErrorText(new Error('Unexpected error'))
    expect(t).toMatch(/Phantom/)
    expect(t).toMatch(/Nothing was sent/)
    expect(t).not.toMatch(/ZEC/)
    expect(isShortOfFunds(new Error('Unexpected error'))).toBe(false)
  })
  test('a closed prompt, a short wallet and slippage keep their own lines', () => {
    expect(tradeErrorText(new Error('User rejected the request'))).toContain('Nothing was signed')
    expect(tradeErrorText(new Error('Transfer: insufficient funds'))).toContain('does not hold enough')
    expect(tradeErrorText(new Error('custom program error: 0x1772'))).toContain('slippage')
    expect(isShortOfFunds(new Error('custom program error: 0x1772'))).toBe(false)
  })
  test('unknown wallet text is passed through as is', () => {
    expect(tradeErrorText(new Error('Something odd'))).toBe('Something odd')
  })
})
