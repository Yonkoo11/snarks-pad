import { describe, expect, test } from 'bun:test'
import { loadKeyText, saveKeyText, forgetKeyText, saveRecord, loadRecord, clearRecord, entryFor, KEY_STORE, RECORD_STORE, type Store } from '../src/lib/launchRecord'

const mem = (): Store & { m: Map<string, string> } => {
  const m = new Map<string, string>()
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}
const broken: Store = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
const KEY = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'
const rec = { mint: 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS', sig: '3xSig', feeWallet: KEY, symbol: 'ABC', state: 'landed' as const }

describe('launch key storage', () => {
  test('survives a closed tab: it is read from the long-lived store', () => {
    const local = mem(); saveKeyText(local, KEY)
    expect(loadKeyText(local, mem())).toBe(KEY)
  })
  test('a key an older version left in the tab store is still found', () => {
    const session = mem(); session.setItem(KEY_STORE, KEY)
    expect(loadKeyText(mem(), session)).toBe(KEY)
  })
  test('junk is ignored, blocked storage does not throw', () => {
    const local = mem(); local.setItem(KEY_STORE, 'not a key!')
    expect(loadKeyText(local, broken)).toBeNull()
    expect(saveKeyText(broken, KEY)).toBe(false)
  })
  test('forget clears both stores', () => {
    const local = mem(), session = mem(); local.setItem(KEY_STORE, KEY); session.setItem(KEY_STORE, KEY)
    forgetKeyText(local, session)
    expect(loadKeyText(local, session)).toBeNull()
  })
})

describe('launch record', () => {
  test('round trip and clear', () => {
    const s = mem(); saveRecord(s, rec)
    expect(loadRecord(s)).toEqual(rec)
    clearRecord(s)
    expect(loadRecord(s)).toBeNull()
  })
  test('a damaged record is none, never a crash', () => {
    const s = mem()
    for (const bad of ['{', 'null', '{"mint":1}', JSON.stringify({ ...rec, feeWallet: 'x' })]) { s.setItem(RECORD_STORE, bad); expect(loadRecord(s)).toBeNull() }
    expect(loadRecord(broken)).toBeNull()
  })
})

describe('what the page does on load', () => {
  const MIN = 1_000_000n
  test('a confirmed launch is finished, never launched again, even with SOL left to spend', () => {
    expect(entryFor(rec, 25_000_000n, MIN)).toBe('finish')
  })
  test('SOL paid but no launch yet resumes', () => expect(entryFor(null, 25_000_000n, MIN)).toBe('resume'))
  test('an empty key is a fresh start', () => {
    expect(entryFor(null, 0n, MIN)).toBe('fresh')
    expect(entryFor(null, null, MIN)).toBe('fresh')
  })
})

describe('pending record', () => {
  test('a record saved before sending keeps its state and blockhash; an old record reads as landed', () => {
    const l = mem()
    saveRecord(l, { ...rec, state: 'sent', blockhash: 'Bh1' })
    expect(loadRecord(l)).toEqual({ ...rec, state: 'sent', blockhash: 'Bh1' })
    l.setItem(RECORD_STORE, JSON.stringify({ mint: rec.mint, sig: rec.sig, feeWallet: rec.feeWallet, symbol: 'ABC' }))
    expect(loadRecord(l)?.state).toBe('landed')
  })
})
