import { describe, expect, test, beforeEach } from 'bun:test'
import { zatsToZecString, zecStringToZats, checkPayment, noirErrorText, payFromNoir } from '../src/lib/noir'

const T1 = 't1asbZ2aQhQHAtxBG26wEWpPbHNNccx2pS6'

describe('noir amounts', () => {
  test('zats to decimal string is exact', () => {
    expect(zatsToZecString('150000')).toBe('0.0015')
    expect(zatsToZecString('100000000')).toBe('1')
    expect(zatsToZecString('123456789')).toBe('1.23456789')
    expect(zatsToZecString('0')).toBeNull()
    expect(zatsToZecString('1.5')).toBeNull()
    expect(zatsToZecString('-5')).toBeNull()
  })
  test('decimal string back to zats', () => {
    expect(zecStringToZats('0.0015')).toBe(150000n)
    expect(zecStringToZats('2')).toBe(200000000n)
    expect(zecStringToZats('1e3')).toBeNull()
    expect(zecStringToZats(undefined)).toBeNull()
  })
})

describe('noir payment check', () => {
  test('accepts a transparent deposit address', () => expect(checkPayment(T1, '150000')).toEqual({ ok: true, amount: '0.0015' }))
  test('refuses a Solana-looking or shielded address', () => {
    expect(checkPayment('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', '150000').ok).toBe(false)
    expect(checkPayment('u1abc', '150000').ok).toBe(false)
  })
  test('refuses a bad amount', () => expect(checkPayment(T1, 'abc').ok).toBe(false))
})

describe('noir error words', () => {
  test('closed approval is calm', () => expect(noirErrorText({ code: 4001, message: 'User rejected' }).declined).toBe(true))
  test('locked', () => expect(noirErrorText(new Error('wallet is locked')).text).toContain('locked'))
  test('unknown error still says nothing was charged', () => expect(noirErrorText(new Error('boom')).text).toContain('Nothing is charged'))
})

describe('payFromNoir against a fake wallet', () => {
  let sent: unknown[]
  beforeEach(() => { sent = [] })
  // Speaks the wallet's real wire format (window.noirwallet.zcash.request({ method, params })), so the SDK wrapper is exercised too.
  const fake = (available: string) => {
    ;(globalThis as any).window = { noirwallet: { isNoirWallet: true, version: '1', zcash: {
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === 'zcash_requestAccounts') return { transparent: 't1x', shielded: 'u1x' }
        if (method === 'zcash_getAccounts') return null
        if (method === 'zcash_getBalance') return { transparent: '0', shielded: available, available }
        if (method === 'zcash_sendTransaction') { sent.push(params![0]); return 'txid123' }
        throw new Error('unexpected ' + method)
      },
      on() {},
    } } }
  }
  test('sends shielded-funded with the exact amount', async () => {
    fake('1.0')
    expect(await payFromNoir(T1, '150000')).toBe('txid123')
    expect(sent).toEqual([{ to: T1, amount: '0.0015', fundingSource: 'shielded' }])
  })
  test('refuses before the wallet opens when the balance is short', async () => {
    fake('0.001')
    await expect(payFromNoir(T1, '150000')).rejects.toThrow('insufficient')
    expect(sent.length).toBe(0)
  })
  test('refuses a bad address before touching the wallet', async () => {
    fake('1.0')
    await expect(payFromNoir('u1abc', '150000')).rejects.toThrow()
    expect(sent.length).toBe(0)
  })
})
