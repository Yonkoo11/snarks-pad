import { describe, expect, test } from 'bun:test'
import { VersionedTransaction } from '@solana/web3.js'
import { ApiError } from '../contract'

// The mock reads `location.href` for its ?xmoney= switch and browser storage at load (both guarded), so both are stubbed before it loads.
const loc = { href: 'http://localhost:5173/coin/x?xmoney=1' }
;(globalThis as { location?: unknown }).location = loc
const store = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v) },
  removeItem: (k: string) => { store.delete(k) },
}
const { mock } = await import('./index')

const refused = async (p: Promise<unknown>): Promise<ApiError> => {
  let err: unknown
  try { await p } catch (e) { err = e }
  expect(err).toBeInstanceOf(ApiError)
  return err as ApiError
}

describe('mock xmoneyClaimQuote', () => {
  const base = '0x' + '12'.repeat(20)
  test('the quote carries a real transaction the creator key signs as fee payer, like the other claims', async () => {
    const coin = (await mock.coins(undefined)).coins[0]!
    const wallet = coin.creatorWallet ?? coin.creator
    const q = await mock.xmoneyClaimQuote({ mint: coin.mint, wallet, baseAddress: base, handle: '@walkhandle' })
    const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(q.txBase64), (ch) => ch.charCodeAt(0)))
    expect(tx.message.staticAccountKeys[0]!.toBase58()).toBe(wallet)
    expect(q.handle).toBe('walkhandle')
    expect(q.baseAddress).toBe(base)
    expect(q.legs.map((l) => l.leg)).toEqual(['usdc', 'eth'])
  })
  test('refuses a wallet that is not the coin creator, a bad handle, and a page without the switch', async () => {
    const coin = (await mock.coins(undefined)).coins[0]!
    const wallet = coin.creatorWallet ?? coin.creator
    const other = '11111111111111111111111111111111'
    expect((await refused(mock.xmoneyClaimQuote({ mint: coin.mint, wallet: other, baseAddress: base, handle: 'walkhandle' }))).status).toBe(403)
    expect((await refused(mock.xmoneyClaimQuote({ mint: coin.mint, wallet, baseAddress: base, handle: 'way-too-long-handle-here' }))).status).toBe(400)
    loc.href = 'http://localhost:5173/coin/x'
    expect((await refused(mock.xmoneyClaimQuote({ mint: coin.mint, wallet, baseAddress: base, handle: 'walkhandle' }))).status).toBe(404)
    loc.href = 'http://localhost:5173/coin/x?xmoney=1'
  })
})
